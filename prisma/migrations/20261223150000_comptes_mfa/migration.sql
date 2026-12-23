-- Un compte par personne, MFA obligatoire à l'activation, sessions longues
-- mais révocables. Uniquement des ajouts : l'ancien code tourne sans les voir.
ALTER TABLE `User`
  ADD COLUMN `mfaLastStep` INTEGER NULL,
  ADD COLUMN `mfaPendingEnc` VARCHAR(191) NULL,
  ADD COLUMN `setupTokenHash` VARCHAR(191) NULL,
  ADD COLUMN `setupExpiresAt` DATETIME(3) NULL,
  ADD COLUMN `sessionVersion` INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX `User_setupTokenHash_key` ON `User`(`setupTokenHash`);

CREATE TABLE `RecoveryCode` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `hash` VARCHAR(191) NOT NULL,
  `usedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `RecoveryCode_userId_hash_idx`(`userId`, `hash`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `RecoveryCode` ADD CONSTRAINT `RecoveryCode_userId_fkey`
  FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
