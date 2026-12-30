import { ShaderChunk } from 'three';

/** Of three's own filter for `PCFShadowMap`: from what comes before it is chosen where to look until the sum. */
const SCATTERED = /vec2 texelSize = vec2\( 1\.0 \) \/ shadowMapSize;[\s\S]*?\) \* 0\.2;/;

/**
 * A tent over five texels each way, out of nine looks at the map: the card compares four texels in each, and places and
 * weights are such that every texel counts for as much as the tent is high there (Castaño, "Shadow mapping summary").
 */
const TENT = /* glsl */ `vec2 texel = 1.0 / shadowMapSize;
				vec2 place = shadowCoord.xy * shadowMapSize;
				vec2 corner = floor( place + 0.5 );
				vec2 s = place + 0.5 - corner;
				corner = ( corner - 0.5 ) * texel;
				vec2 weightA = 4.0 - 3.0 * s;
				vec2 weightC = 1.0 + 3.0 * s;
				vec2 a = corner + ( ( 3.0 - 2.0 * s ) / weightA - 2.0 ) * texel;
				vec2 b = corner + ( ( 3.0 + s ) / 7.0 ) * texel;
				vec2 c = corner + ( s / weightC + 2.0 ) * texel;
				float z = shadowCoord.z;
				shadow = (
					weightA.y * ( weightA.x * texture( shadowMap, vec3( a, z ) ) + 7.0 * texture( shadowMap, vec3( b.x, a.y, z ) ) + weightC.x * texture( shadowMap, vec3( c.x, a.y, z ) ) ) +
					7.0 * ( weightA.x * texture( shadowMap, vec3( a.x, b.y, z ) ) + 7.0 * texture( shadowMap, vec3( b, z ) ) + weightC.x * texture( shadowMap, vec3( c.x, b.y, z ) ) ) +
					weightC.y * ( weightA.x * texture( shadowMap, vec3( a.x, c.y, z ) ) + 7.0 * texture( shadowMap, vec3( b.x, c.y, z ) ) + weightC.x * texture( shadowMap, vec3( c, z ) ) )
				) / 144.0;`;

/**
 * Has the programs made from now on draw soft shadows evenly. The renderer looks at five places of a disc that it turns
 * from pixel to pixel, which shows as a pattern of dots wherever nothing averages the frames. How soft a shadow is
 * depends on the size of its map alone, not on `radius`.
 */
export function steadyShadows(): void {
  ShaderChunk.shadowmap_pars_fragment = ShaderChunk.shadowmap_pars_fragment.replace(
    SCATTERED,
    TENT,
  );
}
