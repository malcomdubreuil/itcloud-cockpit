-- Images insérées dans les courriels de diffusion (table nouvelle, additive).
CREATE TABLE `MailingImage` (
    `id` VARCHAR(40) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `data` MEDIUMBLOB NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MailingImage_tenantId_idx`(`tenantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `MailingImage` ADD CONSTRAINT `MailingImage_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
