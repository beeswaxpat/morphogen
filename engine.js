// morphogen — tiny WebGL engine: context probe, render targets, 3D mesh, programs, draws
const E = (() => {
  function createGL(canvas, opts, force) {
    opts = Object.assign({ antialias: true, alpha: false, depth: true, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }, opts || {});
    let gl = canvas.getContext('webgl2', opts), v2 = !!gl;
    if (!gl) gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    if (!gl) return null;
    gl.getError();
    const tryFmt = (internal, type) => {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, 4, 4, 0, gl.RGBA, type, null);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && gl.getError() === gl.NO_ERROR;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteTexture(t);
      return ok;
    };
    let mode = 'u8', type = gl.UNSIGNED_BYTE, internal = gl.RGBA;
    const allow = m => !force || force === m;
    if (v2) {
      const cf = gl.getExtension('EXT_color_buffer_float');
      if (allow('f32') && cf && tryFmt(gl.RGBA32F, gl.FLOAT)) { mode = 'f32'; internal = gl.RGBA32F; type = gl.FLOAT; }
      else if (allow('f16') && (cf || gl.getExtension('EXT_color_buffer_half_float')) && tryFmt(gl.RGBA16F, gl.HALF_FLOAT)) { mode = 'f16'; internal = gl.RGBA16F; type = gl.HALF_FLOAT; }
    } else {
      if (allow('f32') && gl.getExtension('OES_texture_float') && tryFmt(gl.RGBA, gl.FLOAT)) { mode = 'f32'; type = gl.FLOAT; }
      else { const h = gl.getExtension('OES_texture_half_float'); if (allow('f16') && h && tryFmt(gl.RGBA, h.HALF_FLOAT_OES)) { mode = 'f16'; type = h.HALF_FLOAT_OES; } }
    }
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const vtex = (gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) || 0) >= 1;
    return { gl, v2, mode, type, internal, buf, vtex };
  }

  function target(ctx, w, h, kind, filter) {
    const gl = ctx.gl;
    const internal = kind === 'state' ? ctx.internal : gl.RGBA;
    const type = kind === 'state' ? ctx.type : gl.UNSIGNED_BYTE;
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    const f = filter || gl.NEAREST;
    const wrap = (ctx.v2 && f === gl.LINEAR) ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb, w, h };
  }

  function del(ctx, t) { if (!t) return; ctx.gl.deleteFramebuffer(t.fb); ctx.gl.deleteTexture(t.tex); }

  function mesh(ctx, cols, rows) {
    const gl = ctx.gl;
    const verts = new Float32Array((cols + 1)*(rows + 1)*2);
    let o = 0;
    for (let j = 0; j <= rows; j++) {
      const v = j/rows;
      for (let i = 0; i <= cols; i++) { verts[o++] = i/cols; verts[o++] = v; }
    }
    const idx = new Uint16Array(cols*rows*6);
    o = 0;
    const stride = cols + 1;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j*stride + i, b = a + 1, c = a + stride, d = c + 1;
        idx[o++] = a; idx[o++] = c; idx[o++] = b;
        idx[o++] = b; idx[o++] = c; idx[o++] = d;
      }
    }
    const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    const ibo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    return { vbo, ibo, count: idx.length, cols, rows };
  }

  function program(ctx, vs, fs) {
    const gl = ctx.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s) + '\n' + src);
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(prog));
    const u = {};
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(prog, i); u[info.name] = { loc: gl.getUniformLocation(prog, info.name), type: info.type }; }
    const attrs = {};
    const na = gl.getProgramParameter(prog, gl.ACTIVE_ATTRIBUTES);
    for (let i = 0; i < na; i++) { const info = gl.getActiveAttrib(prog, i); attrs[info.name] = gl.getAttribLocation(prog, info.name); }
    return { prog, u, a: gl.getAttribLocation(prog, 'p'), attrs };
  }

  function bindUniforms(gl, p, uni) {
    let unit = 0;
    for (const name in uni) {
      const u = p.u[name]; if (!u) continue; const val = uni[name];
      switch (u.type) {
        case gl.SAMPLER_2D: gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, val); gl.uniform1i(u.loc, unit); unit++; break;
        case gl.FLOAT: gl.uniform1f(u.loc, val); break;
        case gl.FLOAT_VEC2: gl.uniform2f(u.loc, val[0], val[1]); break;
        case gl.FLOAT_VEC3: gl.uniform3f(u.loc, val[0], val[1], val[2]); break;
        case gl.FLOAT_VEC4: gl.uniform4f(u.loc, val[0], val[1], val[2], val[3]); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, val); break;
      }
    }
  }

  function draw(ctx, p, tgt, uni) {
    const gl = ctx.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.fb : null);
    gl.viewport(0, 0, tgt ? tgt.w : gl.drawingBufferWidth, tgt ? tgt.h : gl.drawingBufferHeight);
    gl.useProgram(p.prog);
    bindUniforms(gl, p, uni);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.buf);
    gl.enableVertexAttribArray(p.a); gl.vertexAttribPointer(p.a, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function drawMesh(ctx, p, tgt, m, uni, clear) {
    const gl = ctx.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.fb : null);
    gl.viewport(0, 0, tgt ? tgt.w : gl.drawingBufferWidth, tgt ? tgt.h : gl.drawingBufferHeight);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    const bg = clear || [0.028, 0.025, 0.020, 1];
    gl.clearColor(bg[0], bg[1], bg[2], bg[3]);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(p.prog);
    bindUniforms(gl, p, uni);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo);
    gl.enableVertexAttribArray(p.a); gl.vertexAttribPointer(p.a, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
    gl.disable(gl.DEPTH_TEST);
  }

  function flowerMesh(ctx) {
    const gl = ctx.gl;
    const verts = [], idx = [];
    let vCount = 0;
    const pushV = (px, py, pz, nx, ny, nz, u, v, m0, m1, m2, m3) => {
      const nl = Math.hypot(nx, ny, nz) || 1;
      verts.push(px, py, pz, nx/nl, ny/nl, nz/nl, u, v, m0, m1, m2, m3);
      return vCount++;
    };

    // Colossal 180-petal overlapping stained-glass megastructure (6 dense counter-rotating crowns,
    // extending deep inward to R=4.2 so the center feels intimate rather than barren, zero gaps, zero Z-fighting).
    const tierN  = [40, 36, 32, 28, 24, 20];
    const tierL  = [6.2, 5.4, 4.7, 4.1, 3.5, 3.0];
    const tierW  = [1.66, 1.60, 1.54, 1.48, 1.42, 1.36];
    const tierR0 = [11.4, 9.9, 8.4, 7.0, 5.6, 4.2];
    const tierZ0 = [-2.6, -1.5, -0.4, 0.7, 1.7, 2.6];
    const SU = 8, SV = 10;
    const petalPt = (t, u, v, k) => {
      // Broad, lush overlapping flower petal silhouette with full rounded shoulders & pointed botanical tip
      const body = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(v, 0.64))), 0.62);
      const rootFill = 0.52 * (1.0 - v) * (1.0 - v);
      const env = Math.min(1.06, body + rootFill);
      const px = tierR0[t] + v * tierL[t];
      const rawY = u * tierW[t] * env;
      // Sculpted 3D botanical cup + graceful outward crown arch + clean shingle roll (0.185 rad) so
      // every petal overlaps its neighbor cleanly like real lotus/chrysanthemum petals with zero Z-fighting.
      const cup = 0.24 * (1.0 - u*u) * Math.sin(Math.PI * v);
      const arch = 0.42 * Math.sin(v * Math.PI * 0.78) - 0.18 * Math.pow(v, 2.4);
      const rawZ = arch + cup;
      const roll = 0.185;
      const cr = Math.cos(roll), sr = Math.sin(roll);
      const py = rawY * cr - rawZ * sr * 0.25;
      const pz = tierZ0[t] + (k % 2) * 0.035 + rawY * sr + rawZ * cr;
      return [px, py, pz];
    };
    for (let t = 0; t < 6; t++) {
      const N = tierN[t];
      for (let k = 0; k < N; k++) {
        const ang = (k / N) * Math.PI * 2 + t * 0.31;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const baseIdx = vCount;
        for (let iv = 0; iv <= SV; iv++) {
          const v = iv / SV;
          for (let iu = 0; iu <= SU; iu++) {
            const u = (iu / SU) * 2 - 1;
            const p0 = petalPt(t, u, v, k);
            const pU = petalPt(t, Math.min(1, u + 0.025), v, k);
            const pUm = petalPt(t, Math.max(-1, u - 0.025), v, k);
            const pV = petalPt(t, u, Math.min(1, v + 0.025), k);
            const pVm = petalPt(t, u, Math.max(0, v - 0.025), k);
            const tu = [pU[0] - pUm[0], pU[1] - pUm[1], pU[2] - pUm[2]];
            const tv = [pV[0] - pVm[0], pV[1] - pVm[1], pV[2] - pVm[2]];
            const n0 = [tv[1]*tu[2] - tv[2]*tu[1], tv[2]*tu[0] - tv[0]*tu[2], tv[0]*tu[1] - tv[1]*tu[0]];
            const rx = p0[0]*ca - p0[1]*sa, ry = p0[0]*sa + p0[1]*ca;
            const rnx = n0[0]*ca - n0[1]*sa, rny = n0[0]*sa + n0[1]*ca;
            pushV(rx, ry, p0[2], rnx, rny, n0[2], u, v, t, k, 0, Math.abs(u));
          }
        }
        const stride = SU + 1;
        for (let iv = 0; iv < SV; iv++) {
          for (let iu = 0; iu < SU; iu++) {
            const a = baseIdx + iv*stride + iu, b = a + 1, c = a + stride, d = c + 1;
            idx.push(a, b, c, b, d, c);
          }
        }
      }
    }

    const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    const ibo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    return { vbo, ibo, count: idx.length };
  }

  function drawFlower(ctx, p, tgt, m, uni) {
    const gl = ctx.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.fb : null);
    gl.viewport(0, 0, tgt ? tgt.w : gl.drawingBufferWidth, tgt ? tgt.h : gl.drawingBufferHeight);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(p.prog);
    bindUniforms(gl, p, uni);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo);
    const stride = 12 * 4;
    const bindA = (name, size, offset) => {
      const loc = p.attrs[name];
      if (loc == null || loc < 0) return;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset * 4);
    };
    bindA('a_pos', 3, 0);
    bindA('a_nrm', 3, 3);
    bindA('a_uv', 2, 6);
    bindA('a_meta', 4, 8);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
    for (const k of ['a_pos', 'a_nrm', 'a_uv', 'a_meta']) {
      const loc = p.attrs[k];
      if (loc != null && loc >= 0 && loc !== p.a) gl.disableVertexAttribArray(loc);
    }
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
  }

  return { createGL, target, del, mesh, flowerMesh, program, draw, drawMesh, drawFlower };
})();
