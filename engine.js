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
    return { prog, u, a: gl.getAttribLocation(prog, 'p') };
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

  return { createGL, target, del, mesh, program, draw, drawMesh };
})();
