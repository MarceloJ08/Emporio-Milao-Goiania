// The four corners of every surface share one pinhole camera. World units are CSS pixels.
export const vertexSource = `#version 300 es
precision highp float;
in vec3 position;
in vec2 uv;
in float material;
in float leaf;
uniform vec2 viewport;
uniform vec2 lens;                  // focal length, distance advanced
uniform vec2 angles;                // left and right hinge angles
uniform float hinge;
out vec2 texCoord;
flat out int surface;
flat out float angle;
void main() {
  vec3 point = position;
  angle = leaf < 0.0 ? angles.x : angles.y;
  if (leaf != 0.0) {
    float a = angle * leaf;
    vec2 local = point.xz - vec2(hinge * leaf, 0.0);
    point.xz = vec2(cos(a)*local.x + sin(a)*local.y,
                   -sin(a)*local.x + cos(a)*local.y) + vec2(hinge * leaf, 0.0);
  }
  float w = (lens.x - lens.y - point.z) / lens.x;
  gl_Position = vec4(2.0 * point.xy / viewport * vec2(1.0,-1.0), w - 0.008, w);
  texCoord = uv;
  surface = int(material);
}`;

export const fragmentSource = `#version 300 es
precision highp float;
uniform sampler2D timber;
uniform sampler2D hallmark;
uniform sampler2D cellar;
uniform vec4 markBox;
uniform vec2 engraving;             // base exposure, position of the moving source
uniform vec2 gap;                   // projected left and right lock edges, in half-widths
uniform vec2 resolution;
in vec2 texCoord;
flat in int surface;
flat in float angle;
out vec4 color;

vec3 signedWood(vec3 wood, vec2 p) {
  if (min(p.x, p.y) < -0.005 || max(p.x, p.y) > 1.005) return wood;
  vec4 metal = texture(hallmark, p);
  vec2 texel = 1.0 / vec2(textureSize(hallmark, 0));
  float upper = texture(hallmark, p - texel * 1.2).a;
  float lower = texture(hallmark, p + texel).a;
  float seat = texture(hallmark, p - texel * vec2(1., 2.6)).a;
  // A broad area light lifts the entire casting. The narrow reflection passes over it later.
  vec3 alloy = metal.rgb / max(metal.a, .002);
  float brightness = dot(alloy, vec3(.30,.56,.14));
  float facet = clamp(.58 + (lower-upper)*1.4 + (brightness-.60)*1.8, 0., 1.);
  float path = p.x*.76 + p.y*.24 + .08*(1.-facet);
  float distanceToLamp = path - engraving.y;
  float softbox = exp(-21.0 * distanceToLamp * distanceToLamp);
  float filament = exp(-1050.0 * distanceToLamp * distanceToLamp);
  // Polished ridges pick up the light first. The darker faces retain the source patina.
  float exposure = smoothstep(.04,.67,engraving.x*(.70+.58*facet+.22*cos(path*3.1)));
  vec3 relief = vec3(1., .84, .56) * ((lower-upper)*.30 + facet*softbox*.23 + filament*.37);
  float satin = .84 + .14*cos(p.y*6.8-p.x*2.5) + .12*facet;
  vec3 castGold = alloy*satin*(.84+.16*cos(angle)) + relief;
  wood *= 1.0 - .31 * seat * exposure;
  return mix(wood, castGold, metal.a * exposure);
}

void main() {
  if (surface == 5) {
    // Light in the room is only visible through the actual geometric aperture.
    float screenX = 2.0 * gl_FragCoord.x / resolution.x - 1.0;
    float edge = screenX < 0.0 ? gap.x : gap.y;
    float opening = (gap.x + gap.y) * .5;
    float edgeDistance = max(0., edge - abs(screenX));
    float rimLight = exp(-edgeDistance / .052);
    float spill = (1.0-smoothstep(.02,.20,opening)) * .80
      + rimLight * .20 * (1.0-smoothstep(.26,.84,opening));
    vec3 bounce = textureLod(cellar, vec2(.47+texCoord.x*.18, .36+texCoord.y*.36), 5.2).rgb;
    float lamp = smoothstep(.20,.66,dot(bounce,vec3(.45,.46,.09)));
    vec3 amber = mix(vec3(.36,.19,.084),vec3(1.,.83,.57),lamp);
    float bounceAlpha = spill * (.92+.08*lamp);
    float shadow = .38 * exp(-max(0., edge-abs(screenX)) / (.055 + .09 * min(opening,1.)));
    shadow *= smoothstep(.025,.29,opening) * (1.0-smoothstep(.96,1.55,opening));
    float alpha = bounceAlpha + shadow * (1.0-bounceAlpha);
    color = vec4(amber * bounceAlpha + vec3(.072,.035,.016)*shadow*(1.0-bounceAlpha), alpha);
    return;
  }
  vec3 wood = texture(timber, texCoord).rgb;
  if (surface == 1) {
    float turn = sin(angle);
    wood = signedWood(wood, (texCoord-markBox.xy)/markBox.zw);
    // The key light is above the closed doors. The latch catches bounced light from the room.
    float meeting = exp(-abs(texCoord.x - .5) * 49.0);
    wood *= 1.0 - .37 * turn;
    wood += vec3(.17,.073,.017) * meeting * turn;
  } else if (surface == 2) {
    wood = wood * vec3(.68,.49,.36) + vec3(.125,.058,.019) * sin(angle);
  } else if (surface == 3) {
    wood *= vec3(.47,.37,.30);
  } else if (surface == 4) {
    wood = wood * vec3(.61,.51,.44) + vec3(.033,.014,.005);
  }
  color = vec4(wood, 1.);
}`;
