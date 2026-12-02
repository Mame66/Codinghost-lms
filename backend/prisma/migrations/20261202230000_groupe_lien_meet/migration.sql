-- Lien Google Meet des groupes en ligne
-- Migration tolérante : ne crée la colonne que si elle n existe pas encore.

ALTER TABLE "Group" ADD COLUMN IF NOT EXISTS "meetUrl" TEXT;
