import { Color, MeshStandardMaterial } from 'three';
import { type Finish, inLampRoom, type LampRoom, OPENING } from './lamp-room.ts';

const WEAR = {
  vertex: 'attribute vec2 wear; varying vec2 vWear;',
  place: 'vWear = wear;',
};

/** Where in the shade a point is, and how much light of the tubular bulb reaches it there. */
const BULB = /* glsl */ `
  float fromBulb(vec3 at) {
    vec3 p = at - vec3(0.0, ${(OPENING.y + 0.9).toFixed(2)}, ${OPENING.z.toFixed(2)});
    vec3 off = p - vec3(clamp(p.x, -4.0, 4.0), 2.0, 0.8);
    return 95.0 / pow(dot(off, off) + 3.0, 1.6);
  }
`;

export interface BrassOptions {
  /** Gilt, and well kept. */
  fresh?: boolean;
  /** What is cut into it: may change `diffuseColor`, `deep` and `grain`. */
  engraving?: Pick<Finish, 'name' | 'vertex' | 'place' | 'fragment' | 'color'>;
}

/**
 * Lacquered brass that has aged: the lacquer has worn unevenly, crevices are dark, and the lathe has left its rings on
 * the flat parts. Needs the attribute `wear`; see `turned`.
 */
export function brass(
  room: LampRoom,
  { fresh = false, engraving }: BrassOptions = {},
): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: fresh ? new Color(0.9, 0.66, 0.31) : new Color(0.93, 0.63, 0.27),
    metalness: 1,
    roughness: fresh ? 0.17 : 0.19,
  });
  return inLampRoom(material, room, {
    name: `brass-${fresh}-${engraving?.name}`,
    vertex: WEAR.vertex + (engraving?.vertex ?? ''),
    place: WEAR.place + (engraving?.place ?? ''),
    fragment: 'varying vec2 vWear;' + (engraving?.fragment ?? ''),
    color: /* glsl */ `
      float deep = clamp(vWear.x, 0.0, 1.0);
      vec2 spot = vLamp.xz * 0.45 + vLamp.y * vec2(0.31, -0.22);
      float cloudy = 0.6 * noise(spot + 3.0) + 0.4 * noise(spot * 3.7);
      float specks = smoothstep(0.55, 1.0, noise(vLamp.xz * 2.9 + vLamp.y * 2.1) * (0.6 + 0.5 * cloudy));
      float aged = ${fresh ? '0.25' : '1.0'} * (0.28 * smoothstep(0.35, 0.85, cloudy) + 0.2 * specks) + 0.75 * deep;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.17, 0.065), clamp(aged, 0.0, 0.9));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.02, 0.014), clamp(vWear.x * 2.0 - 2.1, 0.0, 1.0));
      grain = 0.05 * (cloudy - 0.4) + 0.03 * specks + 0.35 * deep;
      ${engraving?.color ?? ''}`,
    bend: /* glsl */ `
      // Rings of the lathe: a slight tilt along the outline.
      float ring = vWear.y * 26.0;
      float fine = 1.0 - smoothstep(0.25, 0.9, fwidth(ring));
      vec3 px = dFdx(vLamp), py = dFdy(vLamp);
      vec3 r1 = cross(py, normalLamp), r2 = cross(normalLamp, px);
      vec3 along = (r1 * dFdx(vWear.y) + r2 * dFdy(vWear.y)) * sign(dot(px, r1));
      float steep = dot(along, along);
      if (vWear.y > 0.0 && steep > 1e-4 * dot(r1, r1))
        normalLamp = normalize(normalLamp + 0.055 * fine * (noise(vec2(ring, 1.7)) - 0.5) * along / sqrt(steep));`,
    mirror: /* glsl */ `
      // Kept below what the tone curve turns white: bright gold stays gold.
      mirrored /= 1.0 + 0.4 * max(mirrored.r, mirrored.g);
      mirrored *= 1.0 - 0.8 * deep;
      // The foot stands in its own light: what it sees of the desk close by is in its shadow.
      mirrored *= mix(1.0, 0.35 + 0.65 * smoothstep(0.0, 5.0, vLamp.y), smoothstep(0.0, -0.2, way.y));`,
    light: /* glsl */ `
      // The light on the desk comes from the wide shade that is mirrored already.
      reflectedLight.directSpecular *= 0.1 * (1.0 - deep) / (1.0 + 0.25 * reflectedLight.directSpecular.r);`,
  });
}

/**
 * Emerald glass over white glass, lit from inside. Light that goes through at a slant meets more of the green, so it
 * deepens toward the outline; the cut edge gathers what has travelled along in the glass. `wear.x` is 1 on that edge.
 */
export function casedGlass(room: LampRoom): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.05 });
  return inLampRoom(material, room, {
    name: 'glass',
    ...WEAR,
    fragment: `varying vec2 vWear;\nvec3 through;\n${BULB}`,
    bend: /* glsl */ `
      // Blown glass is never quite even.
      vec2 on = vLamp.xz * vec2(0.23, 0.31) + vLamp.y * vec2(0.09, 0.27);
      vec2 wave = vec2(noise(on), noise(on + 17.0)) - 0.5 + 0.35 * (vec2(noise(on * 3.1), noise(on * 3.1 + 9.0)) - 0.5);
      normalLamp = normalize(normalLamp + 0.045 * vec3(wave.x, 0.0, wave.y));
      float facing = clamp(dot(normalLamp, towards), 0.0, 1.0);
      float slant = 1.0 - facing;
      float low = smoothstep(${(OPENING.y + 3.2).toFixed(2)}, ${(OPENING.y - 0.4).toFixed(2)}, vLamp.y);
      float thick = 1.0 + 1.6 * slant * slant + 0.35 * low + 0.12 * wave.x;
      // Per thickness of the green layer.
      through = exp(-vec3(3.7, 1.6, 2.35) * thick);
      diffuseColor.rgb = through * 0.24 * (1.0 - 0.6 * vWear.x) + vWear.x * vec3(0.01, 0.10, 0.05);`,
    mirror: /* glsl */ `
      // The pale ceiling where it is lightest: a long, soft band along the crown.
      float across = (atan(way.z, way.y) - 0.35) / 0.26;
      float band = exp(-across * across) * smoothstep(1.0, 0.1, abs(way.x));
      mirrored += (vec3(2.6, 2.5, 2.2) * daylight + vec3(0.9, 0.62, 0.36) * (1.0 - daylight)) * band;
      // Beside so much green even a grey room would look red.
      mirrored = mix(mirrored, vec3(0.92, 1.0, 0.94) * dot(mirrored, vec3(0.3, 0.5, 0.2)), 0.7);`,
    light: /* glsl */ `
      // The bulb is within: what the light for the desk does from above the shade is not to be seen on it.
      reflectedLight.directDiffuse *= 0.25;
      reflectedLight.directSpecular = vec3(0.0);
      float near = fromBulb(vLamp);
      float mottled = 0.94 + 0.12 * noise(vLamp.xz * 1.1 + vLamp.y);
      // Beside daylight the lamp counts for less. Where it shines strongest, more yellow gets through.
      vec3 lit = burning * mix(1.0, 0.6, daylight) * mottled * through
        * (0.25 * near + 1.05 * near * near * vec3(2.6, 1.3, 0.45));
      vec3 edge = (burning * (0.3 + 0.5 * near) + 0.07 * daylight) * vec3(0.12, 0.55, 0.17);
      reflectedLight.indirectDiffuse += mix(lit, edge, vWear.x);`,
  });
}

/** The white inside of the shade, close to the bulb. */
export function opal(room: LampRoom): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: new Color(0.86, 0.82, 0.72),
    roughness: 0.4,
    // Faces seen from the side have depths at the edges of pixels that reach through the glass.
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 1,
  });
  return inLampRoom(material, room, {
    name: 'opal',
    fragment: BULB,
    light:
      'reflectedLight.indirectDiffuse += burning * vec3(1.0, 0.8, 0.52) * (0.5 + 1.9 * fromBulb(vLamp));',
  });
}
