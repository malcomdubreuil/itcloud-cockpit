-- Case « Hébergement » d'une tâche récurrente (colonne nouvelle, additive).
ALTER TABLE `RecurringTask` ADD COLUMN `hebergement` BOOLEAN NOT NULL DEFAULT false;
-- Les forfaits reconnus jusqu'ici à leur titre partent déjà cochés.
UPDATE `RecurringTask` SET `hebergement` = true WHERE `title` REGEXP 'sites?[ -]+web|fiches?[ -]+google';
