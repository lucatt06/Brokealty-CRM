-- "Lead respondido" pasa a llamarse "Lead respondió" y se elimina la etapa "Cierre"
-- (el cierre se registra con Ganado/Perdido). Los negocios y leads que estaban en "Cierre"
-- pasan a "Decisión de compra" de su mismo embudo para no quedar sin etapa.

-- 1) Renombrar.
UPDATE "pipeline_stages" SET "name" = 'Lead respondió'  WHERE "name" = 'Lead respondido';
UPDATE "leads"           SET "stage" = 'Lead respondió' WHERE "stage" = 'Lead respondido';

-- 2) Mover los negocios de "Cierre" a "Decisión de compra" (mismo embudo).
UPDATE "deals" d SET "stageId" = dec."id"
FROM "pipeline_stages" cie
JOIN "pipeline_stages" dec ON dec."pipelineId" = cie."pipelineId" AND dec."name" = 'Decisión de compra'
WHERE d."stageId" = cie."id" AND cie."name" = 'Cierre';

-- 3) Leads con la etapa en texto "Cierre".
UPDATE "leads" SET "stage" = 'Decisión de compra' WHERE "stage" = 'Cierre';

-- 4) Eliminar la etapa (si algún negocio no pudo moverse, queda sin etapa por SET NULL).
DELETE FROM "pipeline_stages" WHERE "name" = 'Cierre';
