-- Produits favoris, communs à tout le monde (colonne nouvelle, additive :
-- l'ancien code tourne sans la voir).
ALTER TABLE `Product` ADD COLUMN `favori` BOOLEAN NOT NULL DEFAULT false;
