-- Suivi par destinataire : ouvertures, réponse, désabonnement. Ajouts seulement.
ALTER TABLE `MailingDelivery`
  ADD COLUMN `openCount` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `firstOpenAt` DATETIME(3) NULL,
  ADD COLUMN `lastOpenAt` DATETIME(3) NULL,
  ADD COLUMN `repliedAt` DATETIME(3) NULL,
  ADD COLUMN `unsubscribedAt` DATETIME(3) NULL;
