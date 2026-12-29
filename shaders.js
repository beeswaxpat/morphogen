// morphogen — shaders (GLSL ES 1.00, runs on WebGL1 and WebGL2)
const SH = {};

SH.VS = `attribute vec2 p; varying vec2 v;
void main(){ v = p*0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

// State texture holds (A, B). Float when the device allows it,
// otherwise packed as two 16-bit fixed-point values in RGBA8.
SH.COMMON = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_state;
#ifdef PACKED
vec2 readT(sampler2D t, vec2 uv){
  vec4 c = floor(texture2D(t, uv)*255.0 + 0.5);
  return vec2(c.r*256.0 + c.g, c.b*256.0 + c.a)/65535.0;
}
vec4 writeS(vec2 s){
  vec2 q = floor(clamp(s, 0.0, 1.0)*65535.0 + 0.5);
  vec2 hi = floor(q/256.0); vec2 lo = q - hi*256.0;
  return vec4(hi.x, lo.x, hi.y, lo.y)/255.0;
}
#else
vec2 readT(sampler2D t, vec2 uv){ return texture2D(t, uv).rg; }
vec4 writeS(vec2 s){ return vec4(clamp(s, 0.0, 1.0), 0.0, 1.0); }
#endif
vec2 readS(vec2 uv){ return readT(u_state, uv); }
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y)*p3.z); }
`;

// Gray-Scott step, dt = 1, 9-point Laplacian (scaled by 1/4 as is standard).
// u_aniso removes a fraction of the diffusion along direction u_n.
// ATLAS mode: the texture is a grid of independent tiles, each with its own (F, k).
SH.SIM = `
uniform vec2 u_px; uniform float u_dA, u_dB;
#ifdef ATLAS
uniform float u_G, u_T; uniform vec4 u_Fk;
#else
uniform float u_F, u_k; uniform vec2 u_n; uniform float u_aniso; uniform vec4 u_paint;
#endif
varying vec2 v;
#ifdef ATLAS
vec2 S(vec2 d, vec2 tile, vec2 loc){ vec2 l = fract(loc + d/u_T); return readS((tile + l)/u_G); }
#else
vec2 S(vec2 d, vec2 tile, vec2 loc){ return readS(fract(v + d*u_px)); }
#endif
void main(){
  vec2 tile = vec2(0.0), loc = vec2(0.0);
  float F, k; vec2 n = vec2(1.0, 0.0); float an = 0.0;
#ifdef ATLAS
  tile = floor(v*u_G); loc = v*u_G - tile;
  F = mix(u_Fk.x, u_Fk.y, (tile.x + 0.5)/u_G);
  k = mix(u_Fk.z, u_Fk.w, (tile.y + 0.5)/u_G);
#else
  F = u_F; k = u_k; n = u_n; an = u_aniso;
#endif
  vec2 c  = S(vec2( 0.0, 0.0), tile, loc);
  vec2 e  = S(vec2( 1.0, 0.0), tile, loc), w  = S(vec2(-1.0, 0.0), tile, loc);
  vec2 nn = S(vec2( 0.0, 1.0), tile, loc), ss = S(vec2( 0.0,-1.0), tile, loc);
  vec2 ne = S(vec2( 1.0, 1.0), tile, loc), nw = S(vec2(-1.0, 1.0), tile, loc);
  vec2 se = S(vec2( 1.0,-1.0), tile, loc), sw = S(vec2(-1.0,-1.0), tile, loc);
  vec2 lap = 0.2*(e + w + nn + ss) + 0.05*(ne + nw + se + sw) - c;
  if (an > 0.0) {
    vec2 fxx = e + w - 2.0*c, fyy = nn + ss - 2.0*c;
    vec2 fxy = 0.25*(ne - nw - se + sw);
    vec2 fnn = n.x*n.x*fxx + 2.0*n.x*n.y*fxy + n.y*n.y*fyy;
    lap -= an*0.25*fnn;
  }
  float a = c.x, b = c.y;
  float abb = a*b*b;
  a += u_dA*lap.x - abb + F*(1.0 - a);
  b += u_dB*lap.y + abb - (F + k)*b;
#ifndef ATLAS
  if (u_paint.w > 0.0) {
    vec2 d = (fract(v - u_paint.xy + 0.5) - 0.5)/u_px; float r = length(d)/u_paint.z;
    b += u_paint.w*exp(-r*r*3.0);
  }
#endif
  gl_FragColor = writeS(vec2(a, b));
}`;

SH.SEED = `
uniform vec2 u_px; uniform float u_seed;
#ifdef ATLAS
uniform float u_G, u_T;
#endif
varying vec2 v;
void main(){
  float b = 0.0;
#ifdef ATLAS
  vec2 tile = floor(v*u_G); vec2 loc = v*u_G - tile;
  for (int i = 0; i < 3; i++) {
    vec2 c = vec2(hash(tile*7.1 + float(i)*13.7 + u_seed), hash(tile*3.3 + float(i)*5.9 + u_seed + 17.0));
    c = 0.15 + 0.7*c;
    vec2 d = (loc - c)*u_T;
    b += 0.5*smoothstep(7.0, 3.0, length(d));
  }
#else
  for (int i = 0; i < 16; i++) {
    vec2 c = vec2(hash(vec2(float(i)*13.7 + u_seed, 1.0)), hash(vec2(float(i)*5.9 + u_seed, 2.0)));
    c = 0.08 + 0.84*c;
    vec2 d = (fract(v - c + 0.5) - 0.5)/u_px;
    b += 0.5*smoothstep(10.0, 4.0, length(d));
  }
#endif
  b += 0.01*hash(v*4096.0 + u_seed);
  gl_FragColor = writeS(vec2(1.0, min(b, 1.0)));
}`;

// Trail texture (RGBA8, linear-filtered): r = smoothed recent activity, g = age, b = B*2
// Note: age increment >= 0.006 (> 1.5/255) so 8-bit RGBA8 textures always step cleanly on every GPU.
SH.TRAIL = `
uniform sampler2D u_trail; varying vec2 v;
void main(){
  vec2 s = readS(v); vec4 t = texture2D(u_trail, v);
  float b = s.y; float prev = t.b*0.5;
  float rawAct = min(1.0, abs(b - prev)*16.0);
  float act = mix(t.r*0.96, rawAct, 0.22);
  if (act < 1.0/255.0) act = 0.0;
  float age = (b > 0.08) ? min(1.0, t.g + 0.006) : max(0.0, t.g - 0.010);
  gl_FragColor = vec4(act, age, min(1.0, b*2.0), 1.0);
}`;

// Sweep display: same layout as TRAIL but no history
SH.DISP = `
varying vec2 v;
void main(){ vec2 s = readS(v); gl_FragColor = vec4(0.0, 0.0, min(1.0, s.y*2.0), 1.0); }`;

// 1D Space-Time Kymograph update: scrolls history downward by 1 row and appends a live 1D slice at the top
SH.KYMO = `
uniform sampler2D u_trail; uniform sampler2D u_kymo; uniform vec3 u_cam; uniform float u_step; varying vec2 v;
void main(){
  if (v.y >= 1.0 - u_step) {
    vec2 suv = fract(vec2(v.x + u_cam.x, u_cam.y + 0.5));
    gl_FragColor = texture2D(u_trail, suv);
  } else {
    gl_FragColor = texture2D(u_kymo, vec2(v.x, v.y + u_step));
  }
}`;

// 1D Space-Time Ribbon renderer: live 1D slice glowing along top crest, trailing downward as branching ribbons
SH.RIBBON = `
uniform sampler2D u_kymo; uniform vec2 u_light; uniform vec4 u_audio;
uniform float u_time, u_fade, u_flat, u_glow, u_pulse, u_neonAmt;
uniform vec3 u_ground, u_rim, u_core, u_core2, u_young, u_ember, u_neon, u_cream;
varying vec2 v;
void main(){
  // Top 18% displays the glowing live 1D oscilloscope crest; lower 82% shows evolving space-time history
  float split = 0.80;
  vec3 col = u_ground*0.62;
  float swell = u_audio.x, ping = u_audio.y, phase = u_audio.z;
  if (v.y < split) {
    float ty = v.y / split; // 0 = oldest bottom, 1 = newest top
    vec4 t = texture2D(u_kymo, vec2(v.x, ty));
    float b = t.b*0.5, act = t.r, age = t.g;
    float bx = (texture2D(u_kymo, vec2(fract(v.x + 1.0/256.0), ty)).b - texture2D(u_kymo, vec2(fract(v.x - 1.0/256.0), ty)).b)*0.5;
    float by = (texture2D(u_kymo, vec2(v.x, min(0.996, ty + 1.0/256.0))).b - texture2D(u_kymo, vec2(v.x, max(0.004, ty - 1.0/256.0))).b)*0.5;
    vec3 nrm = normalize(vec3(-bx*5.5, -by*4.5, 1.0));
    vec3 L = normalize(vec3(u_light, 0.95));
    float diff = clamp(dot(nrm, L), 0.0, 1.0);
    float m = smoothstep(0.025, 0.30, b);
    float w = 0.5 + 0.5*sin(6.2832*(v.x*1.2 + u_time/85.0) + ty*3.5);
    vec3 core = mix(u_core, u_core2, smoothstep(0.2, 0.8, w));
    vec3 tissue = mix(u_rim, core, smoothstep(0.10, 0.30, b));
    tissue = mix(u_young, tissue, smoothstep(0.0, 0.88, age));
    tissue *= 0.62 + 0.54*diff;
    float timeFade = smoothstep(0.0, 0.16, ty);
    col = mix(u_ground*0.68, tissue, m*timeFade);
    float edge = smoothstep(0.015, 0.09, length(vec2(bx, by)));
    float neon = u_neonAmt*u_glow*(1.0 + 0.45*u_pulse + 0.42*swell);
    col += u_neon*edge*(0.24 + 0.36*act)*neon*timeFade;
    col += mix(u_neon, u_ember, 0.5)*act*(0.16 + 0.36*m)*(0.6 + 0.35*neon)*timeFade;
    // Soft harmonic sound wave gliding smoothly down the time tapestry
    float wave = 0.5 + 0.5*sin(ty*16.0 + phase - v.x*4.0);
    col += mix(u_neon, u_cream, 0.45)*pow(wave, 5.0)*(0.08 + 0.20*m)*(swell*0.75 + ping*0.45)*u_glow*timeFade;
    // Subtle time strata grid lines
    float line = smoothstep(0.96, 0.995, abs(sin(ty*38.0)))*(1.0 - m)*0.08;
    col += u_neon*line*u_glow;
    // Bright present-moment horizon seam
    col += mix(u_neon, u_cream, 0.4)*exp(-pow((split - v.y)/0.006, 2.0))*(0.32 + 0.25*swell);
  } else {
    // Upper live 1D wave profile above the present horizon
    float uy = (v.y - split) / (1.0 - split);
    vec4 topS = texture2D(u_kymo, vec2(v.x, 0.996));
    float b = topS.b*0.5, act = topS.r;
    float h = smoothstep(0.01, 0.36, b)*0.68 + 0.08;
    float fill = smoothstep(h + 0.02, h - 0.03, uy);
    float crest = exp(-pow((uy - h)/0.022, 2.0));
    vec3 wcol = mix(u_rim, u_young, clamp(uy/max(h, 0.05), 0.0, 1.0));
    col = mix(u_ground*0.54, wcol*(0.45 + 0.45*fill), fill*0.65);
    col += mix(u_neon, u_cream, 0.45)*crest*(0.75 + 0.45*act + 0.45*swell + 0.35*ping)*u_glow;
    col += u_neon*exp(-uy*6.0)*(0.12 + 0.18*swell)*u_glow;
  }
  col = mix(col, col*0.6 + u_ground*0.15, u_flat);
  col *= u_fade;
  col += (hash(gl_FragCoord.xy) - 0.5)*(1.2/255.0);
  gl_FragColor = vec4(col, 1.0);
}`;

SH.RENDER = `
uniform sampler2D u_trail; uniform vec2 u_px; uniform vec2 u_light; uniform vec2 u_mouse;
uniform float u_time, u_fade, u_flat, u_glow, u_pulse, u_neonAmt; uniform vec3 u_cam;
uniform vec3 u_ground, u_rim, u_core, u_core2, u_young, u_ember, u_neon; varying vec2 v;
// the passage: the field folded into a kaleidoscopic tunnel and flown through
uniform float u_hyper, u_travel, u_rot, u_seg, u_aspect, u_break, u_dark, u_bloom, u_unfold, u_go, u_pair, u_spin; uniform vec3 u_spark, u_cream, u_gold;
// live agent beacon pulse: xy = uv, z = phase (0..1), w = strength
uniform vec4 u_beacon;
// live audio resonance: x = chordSwell, y = bellPing, z = wavePhase, w = thresholdStillness
uniform vec4 u_audio;
// Nothing flashes: all light, bands and breathing stay calm and slow (well under 0.5 Hz).
float breathe(){ return 1.0 + 0.032*u_hyper*sin(u_time*0.42); }
vec3 jewel(float i){
  i = mod(i, 5.0);
  if (i < 1.0) return vec3(0.86, 0.46, 0.32);   // clay
  if (i < 2.0) return vec3(0.80, 0.22, 0.50);   // rose
  if (i < 3.0) return vec3(0.16, 0.66, 0.64);   // teal
  if (i < 4.0) return vec3(0.48, 0.32, 0.86);   // violet
  return vec3(1.00, 0.80, 0.44);                // gold
}
vec2 tunnel(vec2 q, float rot, float segN, float scale, float trav, out float r, out float ang, out float depth, out float seam, out float petal){
  vec2 p = (q - 0.5)*vec2(u_aspect, 1.0);
  r = length(p); ang = atan(p.y, p.x);
  float rr = r*(1.0 + 0.015*u_hyper*sin(r*28.0 - u_time*1.2));
  float seg = 6.2832/segN;
  float a = mod(ang + rot, seg); a = abs(a - 0.5*seg);
  seam = min(a, 0.5*seg - a)*r;
  petal = floor(mod(ang + rot, 6.2832)/(0.5*seg));
  depth = scale*breathe()/max(rr, 0.015) + trav;
  return vec2(a/(0.5*seg)*0.5 + u_cam.x + 0.03*depth, depth + u_cam.y);
}
// Layered Cathedral Chrysanthemum: five leaded stained-glass rose-window tiers drifting in
// counter-rotating harmony with iridescent bevel refraction, cathedral tracery and an audio-breathing core.
vec4 chrysanthemum(vec2 q, float bx, float by, out float outer){
  vec2 p0 = (q - 0.5)*vec2(u_aspect, 1.0);
  float S = 1.0 + 7.0*u_go*u_go;
  p0 /= S;
  float r0 = length(p0);
  float audioB = 1.0 + 0.028*u_audio.x + 0.015*u_audio.y;
  float unfold = u_unfold*(1.0 + 0.016*sin(u_time*0.42))*audioB;
  vec3 col = vec3(0.010, 0.007, 0.018);
  float mask = smoothstep(0.84*unfold + 0.025, 0.75*unfold, r0);
  outer = 1.0 - mask;
  vec2 par = u_mouse*(1.0 - u_go);
  // Subtle cathedral halo aura behind the outer lancet petals
  float halo = exp(-r0*r0*3.6)*(0.18 + 0.24*u_audio.x + 0.14*u_audio.y)*unfold;
  col += mix(u_neon, u_gold, 0.5)*halo;
  for (int i = 0; i < 5; i++) {
    float k = float(i);
    // layered 3D parallax: inner rose-window tiers float subtly closer to the viewer
    vec2 p = p0 - par*(0.008 + 0.0075*k)*unfold;
    float r = length(p), ang = atan(p.y, p.x);
    float R = (0.74 - 0.125*k)*unfold;
    float N = k < 2.0 ? u_seg*2.0 : (k < 4.0 ? u_seg : u_seg);
    float dir = mod(k, 2.0) < 0.5 ? 1.0 : -1.0;
    float spd = 1.0 - 0.18*k;
    float t = (ang + dir*u_spin*spd)*N*0.5 + k*0.65;
    float rho = abs(cos(t));
    float shapePow = k < 1.0 ? 0.85 : (k > 3.0 ? 0.55 : 0.70);
    float e = R*(0.50 + 0.50*pow(rho, shapePow));
    float inside = smoothstep(e + 0.0038, e - 0.0038, r);
    // deep cathedral shadow cast onto lower petal tiers
    col *= 1.0 - 0.62*smoothstep(e + 0.042, e, r)*(1.0 - inside);
    float tr = floor(t/3.14159 + 0.5);
    float idx = mod(tr, N);
    float tt = t - tr*3.14159;
    float along = r/max(e, 0.01);
    float side = tt > 0.0 ? 1.0 : 0.0, outerPane = along > 0.56 ? 1.0 : 0.0;
    vec3 jw = jewel(idx + k*2.0);
    vec3 glass = mix(jw, jewel(idx + k*2.0 + 1.0 + side), 0.12 + 0.12*outerPane);
    vec2 fuv = vec2(fract(t/3.14159 + 0.5)*0.30 + bx + k*0.21, r/max(R, 0.01)*0.45 + by + k*0.17 - u_time*0.01);
    float b = texture2D(u_trail, fract(fuv)).b*0.5;
    float cell = smoothstep(0.10, 0.28, b);
    // leaded glass geometry + delicate inner cathedral filigree arch
    float arcw = r*2.0/N;
    float dOut = abs(r - e);
    float dJoin = (1.5708 - abs(tt))*arcw;
    float dRib = abs(tt)*arcw;
    float dBar = abs(r - 0.56*e);
    float dArch = abs(r - (0.32 + 0.12*cos(tt*2.0))*e);
    float dPane = min(min(dJoin, dRib), dBar);
    float dLead = min(dOut, dPane);
    float sheen = 1.0 + 0.16*dot(normalize(p + vec2(0.0001)), normalize(u_light + par*0.9 + vec2(0.0001)));
    float through = (0.72 + 0.64*smoothstep(0.0, 0.048, dPane)*smoothstep(0.0, 0.048, dOut))*sheen;
    glass = mix(glass, glass*glass*1.75, 0.45);
    // Sound-linked luminous wave flowing gently outward across the cathedral petals
    float soundWave = 0.5 + 0.5*sin(r*20.0 - u_audio.z - k*0.9);
    float audioGlow = (0.16*u_audio.x + 0.14*u_audio.y)*pow(soundWave, 3.0);
    vec3 pc = glass*through*(0.88 + 0.24*cell + audioGlow);
    pc += mix(glass, u_cream, 0.62)*0.12*cell*smoothstep(0.02, 0.06, dPane);
    // Delicate inner rose-window gold tracery vein
    float filigree = exp(-pow(dArch/0.0022, 2.0))*0.28*(0.7 + 0.6*u_audio.x);
    pc += mix(u_gold, u_cream, 0.5)*filigree;
    // Leaded came + iridescent prism refraction catching along the bevel
    float lw = 0.0038;
    float lead = 1.0 - smoothstep(lw*0.55, lw, dLead);
    float catchLight = exp(-pow((dLead - lw)/0.0014, 2.0));
    vec3 prism = mix(mix(glass, u_neon, 0.45), u_cream, 0.45 + 0.25*sin(ang*3.0 + k + u_time*0.4));
    pc = mix(pc, vec3(0.022, 0.018, 0.028), lead);
    pc += prism*catchLight*(0.30 + 0.26*u_audio.x + 0.20*u_audio.y);
    col = mix(col, pc*(0.82 + 0.055*k), inside);
    col = mix(col, vec3(0.022, 0.018, 0.028), (1.0 - smoothstep(lw*0.55, lw, dOut))*step(r, e + lw));
  }
  // Volumetric breathing core heart linked to the lo-fi chord swells
  vec2 pe = p0 - par*0.042*unfold;
  float re = length(pe);
  float eye = exp(-re*re*760.0)*(1.0 - u_go);
  float coreHalo = exp(-re*re*48.0)*(1.0 - u_go)*(0.30 + 0.35*u_audio.x + 0.22*u_audio.y);
  col += u_cream*eye*1.05 + mix(u_gold, u_neon, 0.35)*coreHalo;
  float hole = smoothstep(0.02 + 0.30*u_go, 0.0 + 0.28*u_go, r0);
  return vec4(col, mask*(1.0 - hole)*u_bloom);
}
vec3 shade(vec2 uv, vec3 neonCol, float lift){
  uv = fract(uv);
  vec4 t = texture2D(u_trail, uv);
  float b = t.b*0.5, act = t.r, age = t.g;
  // relief: the field as a low landscape lit from u_light
  float bx = (texture2D(u_trail, fract(uv + vec2(u_px.x, 0.0))).b - texture2D(u_trail, fract(uv - vec2(u_px.x, 0.0))).b)*0.5;
  float by = (texture2D(u_trail, fract(uv + vec2(0.0, u_px.y))).b - texture2D(u_trail, fract(uv - vec2(0.0, u_px.y))).b)*0.5;
  vec3 nrm = normalize(vec3(-bx*4.0, -by*4.0, 1.0));
  vec3 L = normalize(vec3(u_light, 0.9));
  float diff = clamp(dot(nrm, L), 0.0, 1.0);
  float spec = pow(clamp(dot(nrm, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0, 1.0), 28.0);
  float m = smoothstep(0.03, 0.30, b);
  // two hues share the tissue, in slow patches that drift across the field
  float w = 0.5 + 0.5*sin(6.2832*(uv.x*1.1 + 0.25*sin(u_time/95.0)) + u_time/70.0)*sin(6.2832*(uv.y*0.8 - u_time/80.0) + 1.7);
  vec3 core = mix(u_core, u_core2, smoothstep(0.2, 0.8, w));
  vec3 tissue = mix(u_rim, core, smoothstep(0.12, 0.30, b));
  tissue = mix(u_young, tissue, smoothstep(0.0, 0.9, age));
  tissue *= 0.70 + 0.48*diff;
  tissue += spec*0.12;
  vec3 col = mix(u_ground, tissue, m);
  // neon: edges glow in the grade's own light, more where the field is moving, flaring on events
  float edge = smoothstep(0.015, 0.09, length(vec2(bx, by)));
  float neon = u_neonAmt*u_glow*(1.0 + 0.55*u_pulse + 0.35*u_audio.x) + lift;
  col += neonCol*edge*(0.20 + 0.36*act)*neon;
  col += mix(neonCol, u_ember, 0.5)*act*(0.18 + 0.38*m)*(0.6 + 0.35*neon);
  if (u_audio.x + u_audio.y > 0.01) {
    float rr = length(uv - 0.5);
    float hw = pow(0.5 + 0.5*sin(rr*20.0 - u_audio.z), 5.0);
    col += mix(neonCol, u_cream, 0.45)*hw*(0.05 + 0.16*m)*(u_audio.x*0.7 + u_audio.y*0.45)*u_glow;
  }
  if (u_beacon.w > 0.001) {
    vec2 db = fract(uv - u_beacon.xy + 0.5) - 0.5;
    float rb = length(db);
    float ring = exp(-pow((rb - u_beacon.z*0.32)/0.012, 2.0))*u_beacon.w*(1.0 - u_beacon.z);
    col += mix(neonCol, u_cream, 0.5)*ring*0.85;
  }
  return col;
}
void main(){
  // a slow camera: u_cam.xy pans, u_cam.z zooms; the field is periodic so the pan never ends
  vec3 col = shade(u_cam.xy + (v - 0.5)/u_cam.z, u_neon, 0.0);
  if (u_hyper > 0.001) {
    float r, ang, depth, seam, petal;
    vec2 tuv = tunnel(v, u_rot, u_seg, 0.22, u_travel, r, ang, depth, seam, petal);
    // Deep otherworldly cosmic hyperspace: obsidian-indigo void threaded with glowing ultraviolet,
    // bioluminescent sapphire-cyan, cosmic magenta and distant starlight filaments (zero beige/pizza stripes).
    float sp = depth*0.16 - u_time*0.055;
    vec3 nebulaA = mix(vec3(0.20, 0.07, 0.62), vec3(0.04, 0.68, 0.98), 0.5 + 0.5*sin(sp*6.2832));
    vec3 nebulaB = mix(vec3(0.84, 0.14, 0.68), vec3(0.18, 0.92, 0.86), 0.5 + 0.5*cos(sp*6.2832 + 1.4));
    vec3 cosmicCol = mix(nebulaA, nebulaB, 0.5 + 0.5*sin(ang*2.0 + depth*0.9 - u_time*0.18));

    // Sample living Gray-Scott reaction-diffusion filaments and suspend them inside deep cosmic space
    vec4 t1 = texture2D(u_trail, fract(tuv));
    float b1 = t1.b*0.5, act1 = t1.r;
    float bx1 = (texture2D(u_trail, fract(tuv + vec2(u_px.x*1.5, 0.0))).b - texture2D(u_trail, fract(tuv - vec2(u_px.x*1.5, 0.0))).b)*0.5;
    float by1 = (texture2D(u_trail, fract(tuv + vec2(0.0, u_px.y*1.5))).b - texture2D(u_trail, fract(tuv - vec2(0.0, u_px.y*1.5))).b)*0.5;
    float fil1 = smoothstep(0.02, 0.14, length(vec2(bx1, by1)));
    float body1 = smoothstep(0.06, 0.34, b1);

    vec3 deepSpace = vec3(0.012, 0.008, 0.032) + nebulaA*0.09*smoothstep(0.05, 0.75, r);
    vec3 tc = deepSpace;
    tc += cosmicCol * (body1*0.36 + fil1*0.92 + act1*0.45) * (0.75 + 0.35*u_glow);
    tc += mix(cosmicCol, vec3(0.92, 0.96, 1.0), 0.65) * pow(fil1, 2.2) * 0.42;

    // Subtle chromatic prismatic split along rushing plasma edges
    float fo = min(0.018, 0.0005/max(r*r, 0.0001));
    float bR = texture2D(u_trail, fract(tuv + vec2(0.0, fo))).b;
    float bB = texture2D(u_trail, fract(tuv - vec2(0.0, fo))).b;
    tc += (vec3(0.95, 0.28, 0.78)*(bR - t1.b) + vec3(0.16, 0.88, 1.0)*(bB - t1.b))*0.55*u_hyper;

    // Deeper counter-rotating crystalline filament veil (twice the symmetry folds, faster parallax)
    float r2, ang2, depth2, seam2, petal2;
    vec2 tuv2 = tunnel(v, -u_rot*1.55 + 0.5, u_seg*2.0, 0.13, u_travel*1.45 + 7.0, r2, ang2, depth2, seam2, petal2);
    float b2 = texture2D(u_trail, fract(tuv2)).b*0.5;
    float fog = smoothstep(0.02, 0.32 + 0.32*u_break, r);
    tc += mix(nebulaB, vec3(0.75, 0.90, 1.0), 0.38) * smoothstep(0.10, 0.30, b2) * 0.42 * u_hyper * fog;

    // Faint translucent hyperspace lattice seams & depth rings (no harsh checkerboard!)
    float seams = exp(-pow(seam/0.0024, 2.0));
    float rf = fract(depth*0.55);
    float ring = smoothstep(0.024, 0.0, min(rf, 1.0 - rf));
    tc += mix(nebulaA, vec3(0.76, 0.92, 1.0), 0.52)*(seams*0.24 + ring*0.18)*u_hyper*fog;

    // Rushing radial hyper-starlight & wormhole warp streaks flying past your periphery
    float warpLines = pow(abs(cos(ang*u_seg*2.0 + depth*1.8 - u_rot*3.2)), 20.0) * smoothstep(0.05, 0.58, r);
    tc += mix(vec3(0.28, 0.85, 1.0), vec3(0.94, 0.86, 1.0), 0.5) * warpLines * 0.34 * u_hyper * (0.4 + 0.6*u_go);
    // Streaming non-local cosmic star motes warped along hyperspace depth
    float angBand = floor((ang + 3.14159) / 6.28318 * 48.0);
    float dCell = floor(depth * 2.2);
    float starSeed = hash(vec2(angBand, dCell));
    if (starSeed > 0.82) {
      float aMid = ((angBand + 0.5)/48.0)*6.28318 - 3.14159;
      float dMid = fract(depth * 2.2) - 0.5;
      float dAng = abs(ang - aMid) * r * 36.0;
      float streak = exp(-dAng*dAng*14.0) * exp(-dMid*dMid*18.0) * smoothstep(0.04, 0.32, r);
      vec3 starHue = mix(vec3(0.55, 0.88, 1.0), vec3(1.0, 0.72, 0.96), fract(starSeed * 19.7));
      tc += starHue * streak * 1.15 * u_hyper;
    }

    // Smooth wormhole depth pulse (calm, zero harsh flashing)
    tc *= 1.0 + 0.08*u_hyper*sin(depth*10.0 - u_time*5.4);
    float breath = 0.90 + 0.08*sin(u_time*0.45) + 0.15*u_pulse;

    // Dark cosmic hyperspace variant: ultra-deep midnight void with sharp bioluminescent cyan-violet filaments
    if (u_dark > 0.001) {
      vec3 dk = (vec3(0.006, 0.004, 0.018) + cosmicCol * fil1 * 0.72 + vec3(0.32, 0.82, 1.0) * warpLines * 0.28) * smoothstep(0.08, 0.82, r);
      tc = mix(tc, dk, u_dark * 0.72);
    }

    // Far singularity ahead: luminous sapphire-violet-pearl cosmic beacon (not beige!)
    vec3 far = mix(vec3(0.36, 0.64, 1.0), vec3(0.95, 0.92, 1.0), 0.55 + 0.35*u_break);
    vec3 void_ = vec3(0.010, 0.006, 0.026);
    float fogX = mix(fog, smoothstep(0.04, 0.46 + 0.28*u_break, r), u_dark);
    tc = mix(mix(far*(0.85 + 0.25*u_break)*breath, void_, u_dark*0.7), tc, fogX);
    float rays = pow(abs(cos(ang*6.0 + u_rot*2.0)), 24.0)*exp(-r*(5.2 - 2.8*u_break));
    tc += (vec3(0.88, 0.94, 1.0)*exp(-r*r*95.0/(1.0 + 3.5*u_break))*(1.05 - 0.25*u_break) + vec3(0.45, 0.68, 1.0)*rays*0.45)*breath*u_hyper*(1.0 - u_dark*0.65);

    // the passage opens from the middle; its rim burns while it is opening or closing
    float R = u_hyper*1.35;
    float inside = smoothstep(R, R - 0.25, r);
    if (u_bloom > 0.001) { float outer; vec4 fl = chrysanthemum(v, u_cam.x + 0.13, u_cam.y + 0.41, outer); tc = mix(tc, col*0.35, outer*u_bloom); tc = mix(tc, fl.rgb, fl.a); }
    else if (u_bloom < -0.001) {
      // Pure pitch blackness BOTH outside AND inside the hollow middle while the colossal chry spins.
      // The cosmic hyperspace wormhole only erupts as u_go flies directly through the living petals!
      float b3 = -u_bloom;
      if (b3 > 1.2) {
        float dim = clamp(b3 - 1.2, 0.0, 1.0);
        col = mix(col, vec3(0.0), dim);
        tc = vec3(0.0);
      } else {
        float goReveal = smoothstep(0.08, 0.78, u_go);
        tc = mix(vec3(0.0), tc, goReveal);
        col = mix(col, vec3(0.0), clamp(b3 * 1.15, 0.0, 1.0));
        inside = max(inside, b3);
      }
    }
    col = mix(col, tc, inside);
    float rim = exp(-pow((r - (R - 0.13))/0.045, 2.0))*u_hyper*(1.0 - u_hyper)*4.0*(u_bloom < -0.001 ? 0.0 : 1.0);
    col += mix(vec3(0.32, 0.80, 1.0), u_cream, 0.4)*rim*0.42;
  }
  col = mix(col, col*0.6 + u_ground*0.15, u_flat);
  col *= u_fade;
  col += (hash(gl_FragCoord.xy) - 0.5)*(1.2/255.0);
  gl_FragColor = vec4(col, 1.0);
}`;

// Monumental Pure-Petal 3D Open Floral Crown-Ring (already huge on arrival, counter-spinning in pure void)
SH.VSFLOWER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
attribute vec3 a_pos, a_nrm;
attribute vec2 a_uv;
attribute vec4 a_meta; // x=tier (0..4 pure stained-glass floral gear crowns), y=petalIdx, z=0, w=edge
uniform mat4 u_vp;
uniform float u_time, u_spin, u_unfold, u_go;
uniform vec4 u_audio;
varying vec3 v_pos, v_nrm;
varying vec2 v_uv;
varying vec4 v_meta;

mat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c); }
mat3 rotY(float a){ float c = cos(a), s = sin(a); return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c); }
mat3 rotZ(float a){ float c = cos(a), s = sin(a); return mat3(c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0); }

void main(){
  float tier = a_meta.x;
  vec3 pos = a_pos;
  vec3 nrm = a_nrm;
  float audioB = 1.0 + 0.032*u_audio.x + 0.020*u_audio.y;
  float flyOpen = u_go * u_go;

  // Colossal distant megastructure (6 dense crowns, diameter ~35 units); parts gently as you pass straight through the petals
  float rxy = length(pos.xy);
  float spread = (1.0 + 0.26 * flyOpen) * audioB;
  pos.xy *= spread;
  pos.z = pos.z - rxy * flyOpen * 0.08;
  float dir = mod(tier, 2.0) < 0.5 ? 1.0 : -1.0;
  float gearSpd = 0.52 + 0.12 * tier;
  mat3 R = rotZ(dir * u_spin * gearSpd);
  pos = R * pos;
  nrm = R * nrm;

  // Off-kilter cosmic architectural tilt (~24 deg) so the sweeping 25% arc has unmistakable planetary 3D depth
  float tiltX = 0.40 + 0.08 * sin(u_time * 0.24);
  float tiltY = -0.28 + 0.09 * cos(u_time * 0.19);
  mat3 Rgym = rotY(tiltY) * rotX(tiltX);
  pos = Rgym * pos;
  nrm = normalize(Rgym * nrm);

  v_pos = pos;
  v_nrm = nrm;
  v_uv = a_uv;
  v_meta = a_meta;
  gl_Position = u_vp * vec4(pos, 1.0);
}`;

SH.FSFLOWER = `
uniform sampler2D u_trail;
uniform vec3 u_eye, u_cam, u_neon, u_cream, u_gold, u_spark;
uniform vec2 u_light;
uniform float u_time, u_fade, u_glow, u_bloom, u_go;
uniform vec4 u_audio;
varying vec3 v_pos, v_nrm;
varying vec2 v_uv;
varying vec4 v_meta;

vec3 jewel3D(float i){
  i = mod(floor(i + 0.5), 5.0);
  if (i < 0.5) return vec3(0.94, 0.48, 0.28);   // vibrant coral orange
  if (i < 1.5) return vec3(0.88, 0.20, 0.54);   // luminous ruby magenta
  if (i < 2.5) return vec3(0.12, 0.76, 0.72);   // radiant turquoise
  if (i < 3.5) return vec3(0.54, 0.32, 0.96);   // deep royal violet
  return vec3(1.00, 0.82, 0.36);                // glowing saffron gold
}

// Stained-glass eye ocellus inlaid subtly inside select inner floral petals
vec4 eyeOcellus(vec2 p, vec3 irisCol, float openAmt, float gazeShift) {
  float ex = p.x, ey = p.y / max(0.22, openAmt);
  float arch = max(0.0, 1.0 - ex*ex);
  float dEye = abs(ey) - 0.54 * arch;
  float mask = smoothstep(0.04, -0.03, dEye);
  float bezel = exp(-pow(dEye / 0.045, 2.0)) * smoothstep(1.08, 0.90, abs(ex));
  vec2 ip = vec2(ex - gazeShift * 0.08, ey * 1.12);
  float r = length(ip);
  float ang = atan(ip.y, ip.x);
  float fibers = 0.5 + 0.5 * sin(ang * 18.0 + sin(r * 16.0));
  vec3 sclera = mix(u_cream, u_gold, 0.28) * (0.76 + 0.24 * smoothstep(0.5, 0.15, r));
  vec3 iris = mix(irisCol * 0.75, mix(irisCol, u_gold, 0.45), fibers * 0.65);
  iris += u_cream * exp(-pow((r - 0.24)/0.045, 2.0)) * 0.45;
  float irisMask = smoothstep(0.37, 0.31, r);
  float pupilMask = smoothstep(0.16, 0.11, r);
  vec3 col = mix(sclera, iris, irisMask);
  col = mix(vec3(0.02, 0.015, 0.045), col, 1.0 - pupilMask);
  float glint = exp(-dot(ip - vec2(-0.07, 0.07), ip - vec2(-0.07, 0.07)) * 220.0);
  col += u_cream * glint * 1.25;
  col = mix(col, mix(u_gold, u_cream, 0.35), bezel * 0.85);
  return vec4(col, max(mask, bezel * 0.85));
}

void main(){
  float ti = floor(v_meta.x + 0.5);
  float pi = floor(v_meta.y + 0.5);
  vec3 N = normalize(v_nrm);
  vec3 V = normalize(u_eye - v_pos);
  if (dot(N, V) < 0.0) N = -N;

  vec3 L1 = normalize(vec3(u_light.x*1.3, 1.0, 1.45));
  vec3 L2 = normalize(vec3(-u_light.x*1.0, -0.7, 0.85));
  vec3 Lcore = normalize(-v_pos + vec3(0.0, 0.0, 0.08));
  float diff = clamp(dot(N, L1), 0.0, 1.0);
  float fill = clamp(dot(N, L2), 0.0, 1.0);
  float spec = pow(clamp(dot(N, normalize(L1 + V)), 0.0, 1.0), 46.0);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.2);
  float backLit = pow(clamp(dot(V, -Lcore)*0.5 + 0.5, 0.0, 1.0), 1.8);

  float u = v_uv.x, v = v_uv.y;
  vec3 jw1 = jewel3D(pi + ti * 2.0);
  vec3 jw2 = jewel3D(pi + ti * 2.0 + (u > 0.0 ? 1.0 : 2.0));
  vec3 glass = mix(jw1, jw2, 0.16 + 0.14 * smoothstep(0.48, 0.94, v));
  glass = mix(glass, glass * glass * 1.55, 0.30);

  // Subtle living reaction-diffusion veining inside the stained-glass petals
  vec2 fuv = fract(vec2(u * 0.22 + u_cam.x + ti * 0.19, v * 0.42 + u_cam.y + pi * 0.11 - u_time * 0.018));
  float b = texture2D(u_trail, fuv).b * 0.5;
  float cell = smoothstep(0.08, 0.28, b);

  // Contact shadow along the tucked trailing shingle edge (u < 0) + tier depth gradation for true colossal 3D scale
  float shingleAO = 0.64 + 0.36 * smoothstep(-0.95, 0.25, u);
  float tierDepth = 0.66 + 0.072 * ti;
  float ao = (0.46 + 0.54 * smoothstep(0.0, 0.32, v)) * shingleAO * tierDepth;
  float soundWave = pow(0.5 + 0.5 * sin(v * 14.0 - u_audio.z - ti * 0.9), 3.0);
  vec3 lit = glass * (0.48 + 0.60 * diff + 0.22 * fill) * ao;
  lit += glass * (0.30 + 0.26 * backLit + 0.38 * u_audio.x + 0.26 * u_audio.y) * (0.70 + 0.30 * cell);
  lit += mix(glass, u_cream, 0.42) * 0.14 * cell;
  lit += mix(u_neon, u_gold, 0.5) * soundWave * (0.22 * u_audio.x + 0.16 * u_audio.y) * u_glow;
  lit += mix(u_cream, glass, 0.40) * spec * 0.44;
  lit += mix(u_gold, u_cream, 0.45) * fres * 0.34;

  // Silky-smooth stained-glass eye medallions inlaid into middle-inner petal crowns (tiers 2 & 3).
  // Uses exact integer-snapped ti/pi so zero floating-point boundary flicker ever occurs.
  if (ti > 1.5 && ti < 3.5 && mod(pi, 2.0) < 0.5) {
    float eyePhase = 0.42 + 0.58 * (0.5 + 0.5 * sin(u_time * 0.22 + ti * 1.4 + pi * 0.6));
    vec2 ep = vec2(u * 1.48, (v - 0.50) * 3.4);
    vec4 eye = eyeOcellus(ep, jewel3D(pi + ti + 2.0), 0.78, sin(u_time * 0.35 + pi) * 0.6);
    lit = mix(lit, eye.rgb * (0.78 + 0.40 * diff + 0.26 * u_audio.x), eye.a * eyePhase * 0.90);
  }

  // Crisp stained-glass leaded-came borders, keel vein & gothic petal arch
  float dRim = min(1.0 - abs(u), 1.0 - v);
  float dKeel = abs(u);
  float dArch = abs(v - (0.50 + 0.08 * cos(u * 3.14159)));
  float dFiligree = abs(v - (0.26 + 0.05 * cos(u * 6.28318)));
  float leadRim = 1.0 - smoothstep(0.048, 0.095, dRim);
  float leadKeel = (1.0 - smoothstep(0.022, 0.046, dKeel)) * (1.0 - smoothstep(0.84, 0.95, v));
  float leadArch = 1.0 - smoothstep(0.016, 0.036, dArch);
  float lead = max(max(leadRim, leadKeel * 0.85), leadArch * 0.78);
  float goldVein = exp(-pow(dFiligree / 0.013, 2.0)) * 0.38;
  float bevelLight = exp(-pow((dRim - 0.095) / 0.030, 2.0)) * (0.38 + 0.40 * u_audio.x);

  lit += mix(u_gold, u_cream, 0.4) * goldVein;
  lit = mix(lit, vec3(0.024, 0.018, 0.032), lead * 0.92);
  lit += mix(u_gold, u_cream, 0.5) * bevelLight;

  vec3 col = lit / (1.0 + lit * 0.20);
  col *= u_fade;
  col += (hash(gl_FragCoord.xy) - 0.5) * (1.0 / 255.0);
  float alpha = u_bloom * (1.0 - smoothstep(0.76, 1.0, u_go));
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}`;

// Eagle-Eye 3D Living Organism: GPU-displaced heightfield that morphs seamlessly into a periodic 3D torus
SH.VS3D = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
attribute vec2 p;
uniform sampler2D u_trail;
uniform mat4 u_vp;
uniform vec3 u_cam;
uniform float u_torus, u_time, u_height, u_flat;
varying vec2 v_uv, v_grid;
varying vec3 v_pos, v_nrm, v_tan, v_bitan;
varying float v_edge, v_h;
void main(){
  vec2 rawUV = p + u_cam.xy;
  vec2 fuv = fract(rawUV);
  // 9-tap wide organic Gaussian blur in vertex shader so ridges sculpt into velvety rounded coral domes
  vec2 s1 = vec2(1.0/96.0, 0.0), s2 = vec2(0.0, 1.0/96.0);
  vec2 d1 = vec2(1.0/130.0, 1.0/130.0), d2 = vec2(1.0/130.0, -1.0/130.0);
  vec4 c0 = texture2D(u_trail, fuv);
  vec4 c1 = texture2D(u_trail, fract(fuv + s1)) + texture2D(u_trail, fract(fuv - s1));
  vec4 c2 = texture2D(u_trail, fract(fuv + s2)) + texture2D(u_trail, fract(fuv - s2));
  vec4 c3 = texture2D(u_trail, fract(fuv + d1)) + texture2D(u_trail, fract(fuv - d1));
  vec4 c4 = texture2D(u_trail, fract(fuv + d2)) + texture2D(u_trail, fract(fuv - d2));
  float b = (c0.b*4.0 + (c1.b + c2.b)*2.0 + (c3.b + c4.b)*1.0)/32.0;
  float act = (c0.r*4.0 + (c1.r + c2.r)*2.0 + (c3.r + c4.r)*1.0)/16.0;
  float breath = 1.0 + 0.022*sin(u_time*0.42 + b*3.2);
  float mound = pow(smoothstep(0.012, 0.34, b), 1.25);
  float disp = (mound*0.21 + act*0.04)*u_height*breath*(1.0 - 0.45*u_flat);
  // Eagle-Eye Terrain: rounded floating organic specimen slab
  vec2 q = (p - 0.5)*2.0;
  vec2 dbox = abs(q) - vec2(0.72);
  float sd = length(max(dbox, 0.0)) + min(max(dbox.x, dbox.y), 0.0) - 0.28;
  float edge = smoothstep(0.01, -0.15, sd);
  float dish = -0.04*(1.0 - edge) - 0.025*dot(q, q)*(1.0 - u_torus);
  vec3 posT = vec3(q.x*1.36, disp*edge + dish, q.y*1.36);
  vec3 nrmT = vec3(0.0, 1.0, 0.0);
  vec3 tanT = vec3(1.0, 0.0, 0.0);
  vec3 bitanT = vec3(0.0, 0.0, 1.0);
  // Seamless 3D Torus: exact topological home of the periodic Gray-Scott field
  float phi = p.x*6.2831853;
  float th = p.y*6.2831853;
  float R = 0.86;
  float r = 0.36 + disp*0.46;
  float cp = cos(phi), sp = sin(phi), ct = cos(th), st = sin(th);
  vec3 posO = vec3((R + r*ct)*cp, r*st, (R + r*ct)*sp);
  vec3 nrmO = normalize(vec3(ct*cp, st, ct*sp));
  vec3 tanO = normalize(vec3(-sp, 0.0, cp));
  vec3 bitanO = normalize(vec3(-st*cp, ct, -st*sp));
  float m = smoothstep(0.0, 1.0, u_torus);
  vec3 pos = mix(posT, posO, m);
  vec3 nrm = normalize(mix(nrmT, nrmO, m));
  vec3 tanV = normalize(mix(tanT, tanO, m));
  vec3 bitanV = normalize(mix(bitanT, bitanO, m));
  v_uv = rawUV; v_grid = p; v_pos = pos; v_nrm = nrm; v_tan = tanV; v_bitan = bitanV;
  v_edge = mix(edge, 1.0, m);
  v_h = disp;
  gl_Position = u_vp*vec4(pos, 1.0);
}`;

SH.FS3D = `
uniform sampler2D u_trail;
uniform vec2 u_px, u_light;
uniform vec3 u_eye, u_ground, u_rim, u_core, u_core2, u_young, u_ember, u_neon, u_cream;
uniform float u_time, u_fade, u_flat, u_glow, u_pulse, u_neonAmt, u_torus;
uniform vec4 u_beacon;
uniform vec4 u_audio;
varying vec2 v_uv, v_grid;
varying vec3 v_pos, v_nrm, v_tan, v_bitan;
varying float v_edge, v_h;
void main(){
  if (v_edge < 0.008) discard;
  vec2 uv = fract(v_uv);
  vec4 t = texture2D(u_trail, uv);
  float b = t.b*0.5, act = t.r, age = t.g;
  // per-pixel smooth relief normal from the live trail texture
  vec2 stepU = vec2(u_px.x*2.2, 0.0), stepV = vec2(0.0, u_px.y*2.2);
  float bx = (texture2D(u_trail, fract(uv + stepU)).b - texture2D(u_trail, fract(uv - stepU)).b)*0.5;
  float by = (texture2D(u_trail, fract(uv + stepV)).b - texture2D(u_trail, fract(uv - stepV)).b)*0.5;
  float bump = mix(6.8, 5.2, u_torus)*v_edge;
  vec3 N = normalize(v_nrm - v_tan*(bx*bump) - v_bitan*(by*bump));
  vec3 V = normalize(u_eye - v_pos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(vec3(u_light.x*1.2, 1.35, u_light.y*1.2));
  vec3 L2 = normalize(vec3(-u_light.x, 0.55, -u_light.y));
  float diff = clamp(dot(N, L), 0.0, 1.0);
  float fill = clamp(dot(N, L2), 0.0, 1.0);
  float spec = pow(clamp(dot(N, normalize(L + V)), 0.0, 1.0), 32.0);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.8);
  // subsurface glow: thin coral crests and active dividing tips glow from inside
  float sss = pow(clamp(dot(V, -L)*0.5 + 0.5, 0.0, 1.0), 2.2)*smoothstep(0.06, 0.30, b);
  float m = smoothstep(0.02, 0.28, b);
  float ao = 0.48 + 0.52*smoothstep(0.0, 0.22, b);
  float w = 0.5 + 0.5*sin(6.2832*(uv.x*1.1 + 0.25*sin(u_time/95.0)) + u_time/70.0)*sin(6.2832*(uv.y*0.8 - u_time/80.0) + 1.7);
  vec3 core = mix(u_core, u_core2, smoothstep(0.2, 0.8, w));
  vec3 tissue = mix(u_rim, core, smoothstep(0.10, 0.30, b));
  tissue = mix(u_young, tissue, smoothstep(0.0, 0.88, age));
  tissue *= (0.48 + 0.72*diff + 0.22*fill)*ao;
  tissue += mix(u_young, u_ember, 0.45)*sss*0.36;
  tissue += mix(vec3(1.0), u_neon, 0.28)*spec*(0.24 + 0.16*m);
  // subtle substrate grid and contour rings so the 3D terrain and torus body read cleanly in dark valleys
  vec2 gcell = abs(fract(v_grid*24.0) - 0.5);
  float fineGrid = smoothstep(0.46, 0.495, max(gcell.x, gcell.y))*(1.0 - m)*0.07;
  float contour = smoothstep(0.90, 0.99, abs(sin(v_h*70.0)))*(1.0 - m)*0.16;
  vec3 base = u_ground*(0.90 + 0.55*diff + 0.30*fill) + u_rim*0.28*fres + u_neon*(contour + fineGrid)*u_glow;
  vec3 col = mix(base, tissue, m);
  float slope = smoothstep(0.014, 0.095, length(vec2(bx, by)));
  float neon = u_neonAmt*u_glow*(1.0 + 0.50*u_pulse + 0.38*u_audio.x);
  col += u_neon*slope*(0.22 + 0.38*act)*neon;
  col += mix(u_neon, u_ember, 0.5)*act*(0.20 + 0.38*m)*(0.65 + 0.35*neon);
  col += mix(u_neon, u_cream, 0.3)*fres*(0.16 + 0.38*m)*u_glow;
  if (u_audio.x + u_audio.y > 0.01) {
    float wave3 = pow(0.5 + 0.5*sin(length(v_pos.xz)*9.5 - u_audio.z + v_h*12.0), 5.0);
    col += mix(u_neon, u_cream, 0.45)*wave3*(0.06 + 0.22*m)*(u_audio.x*0.75 + u_audio.y*0.50)*u_glow;
  }
  if (u_beacon.w > 0.001) {
    vec2 db = fract(uv - u_beacon.xy + 0.5) - 0.5;
    float rb = length(db);
    float ring = exp(-pow((rb - u_beacon.z*0.34)/0.018, 2.0))*u_beacon.w*(1.0 - u_beacon.z);
    col += mix(u_neon, u_cream, 0.5)*ring*0.65;
  }
  // soft glowing specimen rim on terrain edge
  float rimLine = exp(-pow((v_edge - 0.18)/0.09, 2.0))*(1.0 - u_torus);
  col += u_neon*rimLine*0.28*u_glow;
  vec3 voidCol = u_ground*0.58;
  col = mix(voidCol, col, smoothstep(0.02, 0.24, v_edge));
  col = mix(col, col*0.6 + u_ground*0.15, u_flat);
  col *= u_fade;
  col += (hash(gl_FragCoord.xy) - 0.5)*(1.2/255.0);
  gl_FragColor = vec4(col, 1.0);
}`;

// True 4D Clifford Torus (zero-distortion embedding on S^3 in R^4 with XW/YW/ZW rotations + stereographic
// projection into 3D) that also smoothly morphs into an interactive 4D W-Slice hyper-cross-section.
SH.VS4D = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
attribute vec2 p;
uniform sampler2D u_trail;
uniform sampler2D u_kymo;
uniform mat4 u_vp;
uniform vec3 u_cam;
uniform vec4 u_wrot; // x=xw, y=yw, z=zw, w=sliceMorph (0=Clifford Fold, 1=W-Slice)
uniform float u_wslice, u_time, u_height, u_flat;
varying vec2 v_uv, v_grid;
varying vec3 v_pos, v_nrm, v_tan, v_bitan;
varying float v_w, v_edge, v_h, v_sliceMask;

float sampleSmoothB(vec2 uv) {
  vec2 fuv = fract(uv);
  vec2 s1 = vec2(1.0/64.0, 0.0), s2 = vec2(0.0, 1.0/64.0);
  vec2 d1 = vec2(1.0/88.0, 1.0/88.0), d2 = vec2(1.0/88.0, -1.0/88.0);
  vec4 c0 = texture2D(u_trail, fuv);
  vec4 c1 = texture2D(u_trail, fract(fuv + s1)) + texture2D(u_trail, fract(fuv - s1));
  vec4 c2 = texture2D(u_trail, fract(fuv + s2)) + texture2D(u_trail, fract(fuv - s2));
  vec4 c3 = texture2D(u_trail, fract(fuv + d1)) + texture2D(u_trail, fract(fuv - d1));
  vec4 c4 = texture2D(u_trail, fract(fuv + d2)) + texture2D(u_trail, fract(fuv - d2));
  return (c0.b*4.0 + (c1.b + c2.b)*2.0 + (c3.b + c4.b)*1.0)/32.0;
}

vec4 rot4D(vec4 q, vec3 ang) {
  float c1 = cos(ang.x), s1 = sin(ang.x);
  q = vec4(q.x*c1 - q.w*s1, q.y, q.z, q.x*s1 + q.w*c1);
  float c2 = cos(ang.y), s2 = sin(ang.y);
  q = vec4(q.x, q.y*c2 - q.w*s2, q.z, q.y*s2 + q.w*c2);
  float c3 = cos(ang.z), s3 = sin(ang.z);
  q = vec4(q.x, q.y, q.z*c3 - q.w*s3, q.z*s3 + q.w*c3);
  return q;
}

vec3 cliffordPt(vec2 gp, float disp, out float wOut) {
  float u = gp.x*6.2831853, vv = gp.y*6.2831853;
  vec4 base = 0.70710678*vec4(cos(u), sin(u), cos(vv), sin(vv));
  vec4 norm4 = 0.70710678*vec4(cos(u), sin(u), -cos(vv), -sin(vv));
  vec4 p4 = normalize(base + norm4*(disp*0.34));
  vec4 r4 = rot4D(p4, u_wrot.xyz);
  wOut = r4.w;
  // True stereographic projection from S^3 pole (0,0,0,1) with smooth conformal radial bound:
  // preserves the plump circular Dupin-cyclide torus cross-section while staying strictly < 0.96 radius
  vec3 s = r4.xyz / (1.10 - r4.w);
  return s * (1.02 / sqrt(1.30 + dot(s, s)));
}

void main(){
  float sm = smoothstep(0.0, 1.0, u_wrot.w);
  vec2 rawUV = p + u_cam.xy;
  float b = sampleSmoothB(rawUV);
  // 4D W-Slice blends live chemistry with time-stratum history and 4D harmonic phase along W
  float wNorm = clamp(u_wslice*0.5 + 0.5, 0.02, 0.98);
  float pastB = texture2D(u_kymo, vec2(fract(rawUV.x), wNorm)).b*0.5;
  float waveW = cos(u_wslice*3.14159 + (p.x - 0.5)*3.6 + (p.y - 0.5)*2.8);
  float sliceGate = smoothstep(-0.35, 0.85, waveW*0.65 + (b - 0.08)*2.4);
  float sliceB = mix(b, (b*0.65 + pastB*0.55)*sliceGate, u_wrot.w);
  float breath = 1.0 + 0.024*sin(u_time*0.42 + sliceB*3.0);
  float mound = pow(smoothstep(0.012, 0.34, sliceB), 1.2);
  float disp = mound*0.26*u_height*breath*(1.0 - 0.4*u_flat);

  // Clifford 4D Torus position + exact analytic-neighbor 3D tangent frame
  float wC, wU, wV;
  float eps = 0.008;
  vec3 posC = cliffordPt(p, disp, wC);
  vec3 posU = cliffordPt(p + vec2(eps, 0.0), disp, wU);
  vec3 posV = cliffordPt(p + vec2(0.0, eps), disp, wV);
  vec3 tanC = normalize(posU - posC + vec3(1e-5, 0.0, 0.0));
  vec3 bitanC = normalize(posV - posC + vec3(0.0, 0.0, 1e-5));
  vec3 nrmC = normalize(cross(bitanC, tanC));

  // W-Slice floating hyper-slab position
  vec2 q = (p - 0.5)*2.0;
  vec2 dbox = abs(q) - vec2(0.72);
  float sd = length(max(dbox, 0.0)) + min(max(dbox.x, dbox.y), 0.0) - 0.28;
  float edgeS = smoothstep(0.01, -0.15, sd);
  float hyperTilt = 0.16*sin(q.x*1.8 + u_wslice*3.14159)*cos(q.y*1.6 - u_wslice*2.2)*edgeS;
  vec3 posS = vec3(q.x*1.38, disp*edgeS*1.25 + hyperTilt, q.y*1.38);
  vec3 nrmS = vec3(0.0, 1.0, 0.0);
  vec3 tanS = vec3(1.0, 0.0, 0.0);
  vec3 bitanS = vec3(0.0, 0.0, 1.0);

  vec3 pos = mix(posC, posS, sm);
  vec3 nrm = normalize(mix(nrmC, nrmS, sm));
  vec3 tanV = normalize(mix(tanC, tanS, sm));
  vec3 bitanV = normalize(mix(bitanC, bitanS, sm));
  v_uv = rawUV; v_grid = p; v_pos = pos; v_nrm = nrm; v_tan = tanV; v_bitan = bitanV;
  v_w = mix(wC, clamp(u_wslice + waveW*0.35, -1.0, 1.0), sm);
  v_edge = mix(1.0, edgeS, sm);
  v_h = disp;
  v_sliceMask = mix(1.0, sliceGate, sm);
  gl_Position = u_vp*vec4(pos, 1.0);
}`;

SH.FS4D = `
uniform sampler2D u_trail;
uniform vec2 u_px, u_light;
uniform vec3 u_eye, u_ground, u_rim, u_core, u_core2, u_young, u_ember, u_neon, u_cream;
uniform float u_time, u_fade, u_flat, u_glow, u_pulse, u_neonAmt, u_wslice;
uniform vec4 u_wrot, u_beacon, u_audio;
varying vec2 v_uv, v_grid;
varying vec3 v_pos, v_nrm, v_tan, v_bitan;
varying float v_w, v_edge, v_h, v_sliceMask;
void main(){
  if (v_edge < 0.008) discard;
  vec2 uv = fract(v_uv);
  vec4 t = texture2D(u_trail, uv);
  float b = t.b*0.5*mix(1.0, v_sliceMask, u_wrot.w), act = t.r, age = t.g;
  vec2 stepU = vec2(u_px.x*2.2, 0.0), stepV = vec2(0.0, u_px.y*2.2);
  float bx = (texture2D(u_trail, fract(uv + stepU)).b - texture2D(u_trail, fract(uv - stepU)).b)*0.5;
  float by = (texture2D(u_trail, fract(uv + stepV)).b - texture2D(u_trail, fract(uv - stepV)).b)*0.5;
  vec3 N = normalize(v_nrm - v_tan*(bx*6.8) - v_bitan*(by*6.8));
  vec3 V = normalize(u_eye - v_pos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(vec3(u_light.x*1.2, 1.35, u_light.y*1.2));
  vec3 L2 = normalize(vec3(-u_light.x, -0.65, -u_light.y));
  float diff = clamp(dot(N, L), 0.0, 1.0);
  float fill = clamp(dot(N, L2), 0.0, 1.0);
  float spec = pow(clamp(dot(N, normalize(L + V)), 0.0, 1.0), 36.0);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.3);
  float m = smoothstep(0.018, 0.28, b);
  // 4th-dimension W-depth chromatic & crystal translucency cue:
  // ana (+W) glows crystalline and bright; kata (-W) shifts deep velvet amethyst/indigo
  float wAmt = clamp(v_w*0.5 + 0.5, 0.0, 1.0);
  vec3 anaCol = mix(u_young, u_cream, 0.42);
  vec3 kataCol = mix(u_ground, u_core2, 0.62)*vec3(0.65, 0.76, 1.28);
  vec3 wTint = mix(kataCol, anaCol, smoothstep(0.12, 0.88, wAmt));
  vec3 tissue = mix(u_core, wTint, 0.56);
  tissue = mix(u_young, tissue, smoothstep(0.0, 0.85, age));
  tissue *= (0.42 + 0.76*diff + 0.24*fill)*(0.58 + 0.58*wAmt);
  tissue += mix(u_cream, u_neon, 0.38)*spec*(0.30 + 0.24*wAmt);
  // Delicate laser-fine Hopf/Clifford hyper-meridians and iso-W contours
  vec2 gcell = abs(fract(v_grid*20.0) - 0.5);
  float hyperGrid = smoothstep(0.478, 0.497, max(gcell.x, gcell.y))*(0.07 + 0.12*(1.0 - m))*(0.65 + 0.55*wAmt);
  float wContour = smoothstep(0.955, 0.996, abs(sin(v_w*12.0 - u_time*0.25)))*(0.12 + 0.12*m);
  vec3 base = u_ground*(0.68 + 0.48*diff) + mix(kataCol, u_neon, wAmt)*(hyperGrid*1.1 + wContour*0.55 + fres*0.42)*u_glow;
  vec3 col = mix(base, tissue, m);
  col += mix(wTint, u_neon, 0.55)*(hyperGrid*0.55 + wContour*0.35)*u_glow;
  float slope = smoothstep(0.014, 0.095, length(vec2(bx, by)));
  float neon = u_neonAmt*u_glow*(1.0 + 0.48*u_pulse + 0.42*u_audio.x);
  col += mix(u_neon, wTint, 0.38)*slope*(0.24 + 0.36*act)*neon;
  col += mix(u_neon, u_ember, 0.45)*act*(0.18 + 0.36*m)*(0.65 + 0.35*neon);
  col += mix(wTint, u_cream, 0.4)*fres*(0.24 + 0.44*m)*(0.7 + 0.5*wAmt)*u_glow;
  // Sound-driven light wave gliding smoothly along the 4th coordinate W
  if (u_audio.x + u_audio.y > 0.01) {
    float wave4 = pow(0.5 + 0.5*sin(v_w*11.0 - u_audio.z + v_h*10.0), 5.0);
    col += mix(u_neon, u_cream, 0.5)*wave4*(0.08 + 0.26*m)*(u_audio.x*0.80 + u_audio.y*0.55)*u_glow;
  }
  if (u_beacon.w > 0.001) {
    vec2 db = fract(uv - u_beacon.xy + 0.5) - 0.5;
    float rb = length(db);
    float ring = exp(-pow((rb - u_beacon.z*0.34)/0.018, 2.0))*u_beacon.w*(1.0 - u_beacon.z);
    col += mix(u_neon, u_cream, 0.5)*ring*0.72;
  }
  vec3 voidCol = u_ground*0.58;
  col = mix(voidCol, col, smoothstep(0.02, 0.22, v_edge));
  col = mix(col, col*0.6 + u_ground*0.15, u_flat);
  col *= u_fade;
  col += (hash(gl_FragCoord.xy) - 0.5)*(1.2/255.0);
  gl_FragColor = vec4(col, 1.0);
}`;

// Text view of the field: box-filtered B at a coarse grid, for morphogen.ascii()
SH.ASCII = `
uniform sampler2D u_trail; uniform vec2 u_cell; varying vec2 v;
void main(){
  float b = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++)
    b += texture2D(u_trail, v + vec2(float(i), float(j))*u_cell*0.33).b;
  gl_FragColor = vec4(b/9.0, 0.0, 0.0, 1.0);
}`;

SH.PROBE = `
uniform sampler2D u_trail; varying vec2 v;
void main(){ vec2 s = readS(v); vec4 t = texture2D(u_trail, v); gl_FragColor = vec4(s.y, s.x, t.r, 1.0); }`;

SH.COPY = `
varying vec2 v;
void main(){ gl_FragColor = texture2D(u_state, v); }`;

// Bring a remembered pattern back into a dead field
SH.MERGE = `
uniform sampler2D u_mem; uniform float u_amt; varying vec2 v;
void main(){
  vec2 c = readS(v); vec2 m = readT(u_mem, v);
  gl_FragColor = writeS(vec2(c.x, max(c.y, m.y*u_amt)));
}`;

// Punch holes into a flat field so patterns can nucleate
SH.POKE = `
uniform vec2 u_px; uniform float u_seed; varying vec2 v;
void main(){
  vec2 c = readS(v); float h = 0.0;
  for (int i = 0; i < 12; i++) {
    vec2 p = vec2(hash(vec2(float(i)*3.7 + u_seed, 5.0)), hash(vec2(float(i)*9.1 + u_seed, 6.0)));
    p = 0.05 + 0.9*p;
    vec2 d = (v - p)/u_px;
    h += smoothstep(12.0, 5.0, length(d));
  }
  h = min(h, 1.0);
  gl_FragColor = writeS(vec2(mix(c.x, 1.0, h), c.y*(1.0 - 0.95*h)));
}`;

// Paint a small glyph (a texture of on/off cells) into the field: B only, A untouched, wrapping cleanly across periodic seams
SH.STAMP = `
uniform sampler2D u_stamp; uniform vec4 u_rect; varying vec2 v;
void main(){
  vec2 c = readS(v);
  vec2 d = fract(v - u_rect.xy + 0.5) - 0.5;
  vec2 q = d/u_rect.zw + 0.5;
  float s = 0.0;
  if (q.x >= 0.0 && q.x <= 1.0 && q.y >= 0.0 && q.y <= 1.0) s = texture2D(u_stamp, q).r;
  s = smoothstep(0.35, 0.65, s);
  gl_FragColor = writeS(vec2(c.x, max(c.y, 0.5*s)));
}`;
