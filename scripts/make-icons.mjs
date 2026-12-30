// Redraws the app icons from public/icons/icon.svg. Run it after changing the
// drawing:  node scripts/make-icons.mjs
//
// sharp comes with Next.js, so this needs nothing installed.

import sharp from "sharp";

const OUTPUTS = [
  ["public/icons/icon-192.png", 192],
  ["public/icons/icon-512.png", 512],
  // Next.js serves this one as the iPhone Home Screen icon.
  ["src/app/apple-icon.png", 180]
];

for (const [file, size] of OUTPUTS) {
  await sharp("public/icons/icon.svg", { density: 300 }).resize(size, size).removeAlpha().png().toFile(file);
  console.log(file);
}
