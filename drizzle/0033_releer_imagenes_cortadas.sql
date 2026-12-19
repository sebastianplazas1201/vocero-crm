-- Descripciones que quedaron a medias por el límite de respuesta: se vuelven a leer.
UPDATE "media_asset" SET "descripcion" = NULL WHERE "kind" = 'image' AND "descripcion" IS NOT NULL AND "descripcion" !~ '[.!?)"”]\s*$';
