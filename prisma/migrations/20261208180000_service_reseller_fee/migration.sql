-- Cote du revendeur propre à un service (NULL = celle du revendeur).
ALTER TABLE `ClientService` ADD COLUMN `resellerFee` DECIMAL(10, 2) NULL;
