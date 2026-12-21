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

SH.RENDER = `
uniform sampler2D u_trail; uniform vec2 u_px; uniform vec2 u_light; uniform vec2 u_mouse;
uniform float u_time, u_fade, u_flat, u_glow, u_pulse, u_neonAmt; uniform vec3 u_cam;
uniform vec3 u_ground, u_rim, u_core, u_core2, u_young, u_ember, u_neon; varying vec2 v;
// the passage: the field folded into a kaleidoscopic tunnel and flown through
uniform float u_hyper, u_travel, u_rot, u_seg, u_aspect, u_break, u_dark, u_bloom, u_unfold, u_go, u_pair, u_spin; uniform vec3 u_spark, u_cream, u_gold;
// live agent beacon pulse: xy = uv, z = phase (0..1), w = strength
uniform vec4 u_beacon;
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
// The chrysanthemum: where a passage begins. Four layers of petals, each petal its own jewel,
// filled with the field and edged in light, unfolding and slowly turning in alternate directions.
// u_go carries you through its middle: the flower grows past you and the tunnel is behind it.
vec4 chrysanthemum(vec2 q, float bx, float by, out float outer){
  vec2 p0 = (q - 0.5)*vec2(u_aspect, 1.0);
  float S = 1.0 + 7.0*u_go*u_go;
  p0 /= S;
  float r0 = length(p0);
  float unfold = u_unfold*(1.0 + 0.016*sin(u_time*0.42));
  vec3 col = vec3(0.012, 0.008, 0.02);
  float mask = smoothstep(0.78*unfold + 0.02, 0.70*unfold, r0);
  outer = 1.0 - mask;
  vec2 par = u_mouse*(1.0 - u_go);
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    // layered 3D parallax: inner rose-window tiers float subtly closer to the viewer
    vec2 p = p0 - par*(0.009 + 0.008*k)*unfold;
    float r = length(p), ang = atan(p.y, p.x);
    float R = (0.66 - 0.14*k)*unfold;
    float N = k < 2.0 ? u_seg*2.0 : u_seg;
    float dir = mod(k, 2.0) < 0.5 ? 1.0 : -1.0;
    float t = (ang + dir*u_spin*(1.0 - 0.25*k))*N*0.5 + k*0.7;   // speeds 1, 3/4, 1/2, 1/4: seamless when spin wraps at 8 pi
    float rho = abs(cos(t));
    float e = R*(0.52 + 0.48*pow(rho, 0.7));
    float inside = smoothstep(e + 0.004, e - 0.004, r);
    // each layer casts a soft shadow on the one behind it, so the flower has depth
    col *= 1.0 - 0.58*smoothstep(e + 0.038, e, r)*(1.0 - inside);
    // stained glass, after a rose window: each petal is leaded into four panes (either side of the
    // midrib, inner and outer), each pane its own piece of glass, lit from behind, the field as its texture
    float tr = floor(t/3.14159 + 0.5);
    float idx = mod(tr, N);
    float tt = t - tr*3.14159;                       // -pi/2..pi/2 across the petal, 0 on the midrib
    float along = r/max(e, 0.01);
    float side = tt > 0.0 ? 1.0 : 0.0, outerPane = along > 0.56 ? 1.0 : 0.0;
    vec3 jw = jewel(idx + k*2.0);
    vec3 glass = mix(jw, jewel(idx + k*2.0 + 1.0 + side), 0.10 + 0.10*outerPane);
    vec2 fuv = vec2(fract(t/3.14159 + 0.5)*0.30 + bx + k*0.21, r/max(R, 0.01)*0.45 + by + k*0.17 - u_time*0.01);
    float b = texture2D(u_trail, fract(fuv)).b*0.5;
    float cell = smoothstep(0.10, 0.28, b);
    // distances to the leads, in screen units: the outline, the joins between petals, the midrib, the cross bar
    float arcw = r*2.0/N;
    float dOut = abs(r - e);
    float dJoin = (1.5708 - abs(tt))*arcw;
    float dRib = abs(tt)*arcw;
    float dBar = abs(r - 0.56*e);
    float dPane = min(min(dJoin, dRib), dBar);
    float dLead = min(dOut, dPane);
    // light comes through: brightest in the middle of a pane, subtly shifting with cursor tilt
    float sheen = 1.0 + 0.12*dot(normalize(p + vec2(0.0001)), normalize(u_light + par*0.8 + vec2(0.0001)));
    float through = (0.70 + 0.62*smoothstep(0.0, 0.05, dPane)*smoothstep(0.0, 0.05, dOut))*sheen;
    glass = mix(glass, glass*glass*1.7, 0.45);   // deeper, richer, the way lit glass reads
    vec3 pc = glass*through*(0.86 + 0.24*cell);
    pc += mix(glass, u_cream, 0.6)*0.11*cell*smoothstep(0.02, 0.06, dPane);
    // the leads: dark came with a faint bright edge where the light catches it
    float lw = 0.0042;
    float lead = 1.0 - smoothstep(lw*0.55, lw, dLead);
    float catchLight = exp(-pow((dLead - lw)/0.0012, 2.0));
    pc = mix(pc, vec3(0.025, 0.02, 0.03), lead);
    pc += mix(glass, u_cream, 0.7)*catchLight*0.24;
    col = mix(col, pc*(0.84 + 0.06*k), inside);
    // the outline lead belongs to the petal, so draw it where the petal edge is, over what lies behind
    col = mix(col, vec3(0.025, 0.02, 0.03), (1.0 - smoothstep(lw*0.55, lw, dOut))*step(r, e + lw));
  }
  // the eye: a small core of light that becomes the way through
  vec2 pe = p0 - par*0.038*unfold;
  float re = length(pe);
  float eye = exp(-re*re*900.0)*(1.0 - u_go);
  col += u_cream*eye*0.95;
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
  float neon = u_neonAmt*u_glow*(1.0 + 0.55*u_pulse) + lift;
  col += neonCol*edge*(0.20 + 0.36*act)*neon;
  col += mix(neonCol, u_ember, 0.5)*act*(0.18 + 0.38*m)*(0.6 + 0.35*neon);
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
    // the light walks a three-stop cycle down the tunnel: clay, cream, gold; no rainbow
    float cyc = fract(depth*0.35 - u_time*0.06)*3.0;
    vec3 irid = cyc < 1.0 ? mix(u_spark, u_cream, cyc) : cyc < 2.0 ? mix(u_cream, u_gold, cyc - 1.0) : mix(u_gold, u_spark, cyc - 2.0);
    vec3 tc = shade(tuv, irid, 0.9*u_hyper);
    float ringI = floor(depth*0.6);
    // the tunnel keeps to two jewels per passage, alternating by petal and ring: stained glass, never a spectrum
    vec3 jw = mod(petal + ringI, 2.0) < 1.0 ? jewel(u_pair) : jewel(u_pair + 2.0);
    float lum = dot(tc, vec3(0.3, 0.59, 0.11));
    // tint the pattern only; empty field stays dark
    float body0 = smoothstep(0.06, 0.40, texture2D(u_trail, fract(tuv)).b*0.5);
    tc = mix(tc, lum*jw*2.1, 0.62*u_hyper*body0);
    // a faint warm/cool split, a screen pixel or two wide: the edges vibrate without turning to rainbow
    float fo = min(0.02, 0.0005/max(r*r, 0.0001));
    float b0 = texture2D(u_trail, fract(tuv)).b;
    float bR = texture2D(u_trail, fract(tuv + vec2(0.0, fo))).b;
    float bB = texture2D(u_trail, fract(tuv - vec2(0.0, fo))).b;
    tc += (u_spark*(bR - b0) + u_cream*(bB - b0)*0.6)*0.5*u_hyper;
    // a second passage inside the first, twice the folds, turning the other way, farther down
    float r2, ang2, depth2, seam2, petal2;
    vec2 tuv2 = tunnel(v, -u_rot*1.6 + 0.5, u_seg*2.0, 0.13, u_travel*1.4 + 7.0, r2, ang2, depth2, seam2, petal2);
    float b2 = texture2D(u_trail, fract(tuv2)).b*0.5;
    float fog = smoothstep(0.02, 0.30 + 0.35*u_break, r);
    tc += mix(jewel(u_pair + 2.0), u_cream, 0.35)*smoothstep(0.10, 0.28, b2)*0.30*u_hyper*fog;
    // the architecture the field hangs on: the mirror seams and the rings between them, faintly lit
    float seams = exp(-pow(seam/0.0028, 2.0));
    float rf = fract(depth*0.6);
    float ring = smoothstep(0.03, 0.0, min(rf, 1.0 - rf));
    tc += mix(irid, u_cream, 0.5)*(seams*0.34 + ring*0.18)*u_hyper*fog*(0.85 + 0.15*sin(depth*2.5 - u_time*0.6));
    // gentle bands of light drift slowly down the tunnel; calm, never flashing
    tc *= 1.0 + 0.045*u_hyper*sin(depth*7.0 - u_time*1.4);
    // far away the tunnel fogs into the light at its end; in a breakthrough the light comes forward
    float breath = 0.90 + 0.08*sin(u_time*0.45) + 0.15*u_pulse;
    // the dark passage: the walls keep only their outlines, lit in cool jewels, and the far end is a deep void
    if (u_dark > 0.001) {
      float ex = (texture2D(u_trail, fract(tuv + vec2(u_px.x, 0.0))).b - texture2D(u_trail, fract(tuv - vec2(u_px.x, 0.0))).b)*0.5;
      float ey = (texture2D(u_trail, fract(tuv + vec2(0.0, u_px.y))).b - texture2D(u_trail, fract(tuv - vec2(0.0, u_px.y))).b)*0.5;
      float outline = smoothstep(0.07, 0.15, length(vec2(ex, ey)));
      vec3 cool = mod(petal + ringI, 2.0) < 1.0 ? jewel(u_pair) : jewel(u_pair + 2.0);
      vec3 dk = (tc*0.04 + cool*outline*0.45)*smoothstep(0.10, 0.85, r);
      tc = mix(tc, dk, u_dark);
    }
    vec3 far = mix(u_spark, u_cream, 0.35 + 0.5*u_break);
    vec3 void_ = vec3(0.010, 0.006, 0.022);
    float fogX = mix(fog, smoothstep(0.05, 0.50 + 0.30*u_break, r), u_dark);
    tc = mix(mix(far*(0.9 + 0.2*u_break)*breath, void_, u_dark), tc, fogX);
    float rays = pow(abs(cos(ang*6.0 + u_rot*2.0)), 24.0)*exp(-r*(5.0 - 3.0*u_break));
    tc += (u_cream*exp(-r*r*90.0/(1.0 + 4.0*u_break))*(1.2 - 0.3*u_break) + u_spark*rays*0.55)*breath*u_hyper*(1.0 - u_dark);
    // what comes out of the dark: the field itself, folded into a slow still form at the center,
    // not flown through; it turns, breathes and draws nearer as the dark comes forward
    if (u_dark > 0.001) {
      float segB = 6.2832/u_seg;
      float aB = mod(ang - u_rot*0.5, segB); aB = abs(aB - 0.5*segB);
      float near = 0.55 + 0.45*u_break;
      vec2 uvB = vec2(aB/(0.5*segB)*0.35 + u_cam.x + 0.31, r*(1.6 - 0.7*near) - u_time*0.012 + u_cam.y + 0.53);
      float bB2 = texture2D(u_trail, fract(uvB)).b*0.5;
      float body = smoothstep(0.12, 0.30, bB2);
      float bx2 = (texture2D(u_trail, fract(uvB + vec2(u_px.x, 0.0))).b - texture2D(u_trail, fract(uvB - vec2(u_px.x, 0.0))).b)*0.5;
      float by2 = (texture2D(u_trail, fract(uvB + vec2(0.0, u_px.y))).b - texture2D(u_trail, fract(uvB - vec2(0.0, u_px.y))).b)*0.5;
      float lineB = smoothstep(0.04, 0.12, length(vec2(bx2, by2)));
      float reach = (1.0 - smoothstep(0.06 + 0.16*near, 0.10 + 0.24*near, r))*(1.0 - 0.8*fogX);
      float slow = 0.84 + 0.16*sin(u_time*0.35 + r*5.0);
      vec3 hue = mix(jewel(u_pair + 1.0), u_cream, 0.2);
      tc += (hue*lineB*0.75 + hue*body*0.08)*reach*slow*u_dark*u_hyper*(0.35 + 0.65*near);
      // a thin ring of light where the void begins
      tc += vec3(0.40, 0.30, 0.75)*exp(-pow((r - (0.30 + 0.35*u_break)*0.55)/0.012, 2.0))*0.35*u_dark*u_hyper;
    }
    // the passage opens from the middle; its rim burns while it is opening or closing
    float R = u_hyper*1.35;
    float inside = smoothstep(R, R - 0.25, r);
    // before you go through, the flower hangs over the dimmed field; the tunnel shows only through its middle
    if (u_bloom > 0.001) { float outer; vec4 fl = chrysanthemum(v, u_cam.x + 0.13, u_cam.y + 0.41, outer); tc = mix(tc, col*0.35, outer*u_bloom); tc = mix(tc, fl.rgb, fl.a); }
    col = mix(col, tc, inside);
    float rim = exp(-pow((r - (R - 0.13))/0.045, 2.0))*u_hyper*(1.0 - u_hyper)*4.0;
    col += mix(u_spark, u_cream, 0.4)*rim*0.42;
  }
  col = mix(col, col*0.6 + u_ground*0.15, u_flat);
  col *= u_fade;
  col += (hash(gl_FragCoord.xy) - 0.5)*(1.2/255.0);
  gl_FragColor = vec4(col, 1.0);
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
  float neon = u_neonAmt*u_glow*(1.0 + 0.50*u_pulse);
  col += u_neon*slope*(0.22 + 0.38*act)*neon;
  col += mix(u_neon, u_ember, 0.5)*act*(0.20 + 0.38*m)*(0.65 + 0.35*neon);
  col += mix(u_neon, u_cream, 0.3)*fres*(0.16 + 0.38*m)*u_glow;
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
