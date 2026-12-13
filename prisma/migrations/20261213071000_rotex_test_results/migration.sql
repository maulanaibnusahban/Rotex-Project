CREATE TABLE `RotexTestResult` (
    `id` CHAR(36) NOT NULL,
    `sessionId` CHAR(36) NOT NULL,
    `topic` VARCHAR(191) NOT NULL,
    `shoulderSide` ENUM('LEFT', 'RIGHT') NOT NULL,
    `targetAngle` DOUBLE NOT NULL,
    `actualAngle` DOUBLE NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL,

    INDEX `RotexTestResult_sessionId_receivedAt_idx` (`sessionId`, `receivedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `RotexDeviceLease` (
    `topic` VARCHAR(191) COLLATE utf8mb4_bin NOT NULL,
    `leaseId` CHAR(36) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`topic`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `RotexTestResult` ADD CONSTRAINT `RotexTestResult_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `TherapySession`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
