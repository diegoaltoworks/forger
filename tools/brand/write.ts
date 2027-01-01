import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, relative} from 'node:path';

import {resvgRasteriser} from './raster';
import {renderBrand} from './render';

export const BRAND_DIR = join(import.meta.dir, '../../assets/brand');

/** Renders the rasters beside the SVGs in `dir` and returns what it wrote, relative to the working directory. */
export function writeBrand(dir: string): string[] {
  const files = renderBrand(name => readFileSync(join(dir, name), 'utf8'), resvgRasteriser);
  mkdirSync(dir, {recursive: true});
  for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes);
  return [...files.keys()].map(n => relative(process.cwd(), join(dir, n)));
}
