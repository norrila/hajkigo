// make_cog.mjs — the demo's cloud-optimised GeoTIFF (COG): a 1 km square of Göteborgs Stad's open
// orthophoto (CC0, 0.25 m per pixel), read once from their WMS with GDAL and written to
// site/cog/, where the static site serves it as a plain file. The viewer reads it straight from
// there with HTTP range requests: no map server.
// Usage: node tools/static/make_cog.mjs [<path to gdal_translate>]
//        (default: gdal_translate on PATH, or the GDAL_TRANSLATE environment variable)
//
// GDAL's WMS driver (https://gdal.org/en/stable/drivers/raster/wms.html) reads the service as a
// raster of the given window and size, block by block; the COG driver
// (https://gdal.org/en/stable/drivers/raster/cog.html) writes tiles and overviews in the order a
// range reader needs them.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const COG_FILE = path.join(ROOT, "site", "cog", "gbg_orto_centrum.tif");

const WMS_URL = "https://opengeodata.goteborg.se/services/ortofoto/wms/v1?";
const WMS_LAYER = "orto"; // the latest colour orthophoto, 0.25 m per pixel (its capabilities' Abstract)
// EPSG:3006 metres, a 1 km square on Centralstationen, the canal and Ullevi, on whole hundreds so the
// pixels fall on the photo's own 0.25 m grid. The viewer has no reprojection for a COG: the file
// must be in EPSG:3006, as the WMS is asked to answer.
const EXTENT = { minE: 319200, minN: 6399800, maxE: 320200, maxN: 6400800 };
const PIXEL_M = 0.25; // the photo's own resolution: finer adds nothing, coarser loses the point of a COG
const BLOCK_PX = 1024; // GDAL asks the WMS for this size at a time, well inside the server's limits
const JPEG_QUALITY = 85; // a photo: lossy JPEG (YCbCr) keeps it far smaller than lossless deflate

function wmsXml() {
  const size = (a, b) => Math.round((b - a) / PIXEL_M);
  return `<GDAL_WMS>
  <Service name="WMS"><Version>1.1.1</Version><ServerUrl>${WMS_URL}</ServerUrl><SRS>EPSG:3006</SRS>
    <ImageFormat>image/jpeg</ImageFormat><Layers>${WMS_LAYER}</Layers></Service>
  <DataWindow><UpperLeftX>${EXTENT.minE}</UpperLeftX><UpperLeftY>${EXTENT.maxN}</UpperLeftY>
    <LowerRightX>${EXTENT.maxE}</LowerRightX><LowerRightY>${EXTENT.minN}</LowerRightY>
    <SizeX>${size(EXTENT.minE, EXTENT.maxE)}</SizeX><SizeY>${size(EXTENT.minN, EXTENT.maxN)}</SizeY></DataWindow>
  <BlockSizeX>${BLOCK_PX}</BlockSizeX><BlockSizeY>${BLOCK_PX}</BlockSizeY><BandsCount>3</BandsCount>
</GDAL_WMS>`;
}

function main(gdalTranslate) {
  const tmp = fs.mkdtempSync(path.join(ROOT, "scratch", "cog-"));
  try {
    const xml = path.join(tmp, "orto.xml");
    fs.writeFileSync(xml, wmsXml());
    fs.mkdirSync(path.dirname(COG_FILE), { recursive: true });
    execFileSync(gdalTranslate, [xml, COG_FILE, "-of", "COG", "-a_srs", "EPSG:3006",
      "-co", "COMPRESS=JPEG", "-co", `QUALITY=${JPEG_QUALITY}`, "-co", "OVERVIEWS=IGNORE_EXISTING"], { stdio: "inherit" });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true }); // only this run's folder
  }
  console.log(`${path.relative(ROOT, COG_FILE)}: ${(fs.statSync(COG_FILE).size / 1048576).toFixed(1)} MB`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv[2] ?? process.env.GDAL_TRANSLATE ?? "gdal_translate");
