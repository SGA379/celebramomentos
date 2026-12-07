UPDATE "ProductImage" AS image
SET "alt" = CASE asset."url"
  WHEN 'https://res.cloudinary.com/chx1ylsa/image/upload/v1793740389/celebramomentos/product_image/2026-11-03/cfec9a99-b145-44ae-adb2-564b098c6309.jpg' THEN 'Taza de cerámica personalizada con foto'
  WHEN 'https://res.cloudinary.com/chx1ylsa/image/upload/v1793045755/celebramomentos/product_image/2026-10-26/57151d91-e46a-488e-a699-e8420bc2188f.jpg' THEN 'Imanes de fotos para nevera personalizados'
  WHEN 'https://res.cloudinary.com/chx1ylsa/image/upload/v1794600480/celebramomentos/product_image/2026-11-13/b6a912e8-1742-4117-adbf-08fdc4688daa.jpg' THEN 'Funda de móvil personalizada con foto'
END
FROM "Asset" AS asset
WHERE image."assetId" = asset."id"
  AND asset."url" IN (
    'https://res.cloudinary.com/chx1ylsa/image/upload/v1793740389/celebramomentos/product_image/2026-11-03/cfec9a99-b145-44ae-adb2-564b098c6309.jpg',
    'https://res.cloudinary.com/chx1ylsa/image/upload/v1793045755/celebramomentos/product_image/2026-10-26/57151d91-e46a-488e-a699-e8420bc2188f.jpg',
    'https://res.cloudinary.com/chx1ylsa/image/upload/v1794600480/celebramomentos/product_image/2026-11-13/b6a912e8-1742-4117-adbf-08fdc4688daa.jpg'
  );
