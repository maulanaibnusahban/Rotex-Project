CREATE TABLE `RotexDevice` (
    `id` VARCHAR(64) NOT NULL,
    `topic` VARCHAR(191) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    UNIQUE INDEX `RotexDevice_topic_key` (`topic`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `RotexDevice` (`id`, `topic`) VALUES ('rotex-001', 'rotex/rotex-001/result');

ALTER TABLE `RotexTestResult` DROP FOREIGN KEY `RotexTestResult_sessionId_fkey`;
ALTER TABLE `RotexTestResult`
    MODIFY `sessionId` CHAR(36) NULL,
    MODIFY `targetAngle` DOUBLE NULL,
    ADD COLUMN `deviceId` VARCHAR(64) NULL,
    ADD COLUMN `resultId` CHAR(32) NULL,
    ADD COLUMN `captureKey` CHAR(64) NULL,
    ADD COLUMN `mode` ENUM('ACTIVE', 'PASSIVE') NOT NULL DEFAULT 'PASSIVE',
    ADD COLUMN `finalAngle` DOUBLE NULL,
    ADD COLUMN `createdAt` DATETIME(3) NULL,
    ADD UNIQUE INDEX `RotexTestResult_deviceId_resultId_key` (`deviceId`, `resultId`);

UPDATE `RotexTestResult`
SET `createdAt` = `receivedAt`,
    `deviceId` = CASE WHEN BINARY `topic` = 'rotex/rotex-001/result' THEN 'rotex-001' ELSE NULL END;

ALTER TABLE `RotexTestResult`
    MODIFY `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD CONSTRAINT `RotexTestResult_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `TherapySession`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT `RotexTestResult_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `RotexDevice`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE `RotexResultConflict` (
    `originalId` CHAR(36) NOT NULL,
    `payloadHash` CHAR(64) NOT NULL,
    `detectedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`originalId`, `payloadHash`),
    CONSTRAINT `RotexResultConflict_originalId_fkey` FOREIGN KEY (`originalId`) REFERENCES `RotexTestResult`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
