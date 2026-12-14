CREATE TABLE `RotexFirmwareSession` (
    `deviceId` VARCHAR(64) NOT NULL,
    `sessionId` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    `captureKey` CHAR(64) NOT NULL,
    PRIMARY KEY (`deviceId`, `sessionId`),
    CONSTRAINT `RotexFirmwareSession_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `RotexDevice`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `RotexTestResult`
    ADD COLUMN `firmwareSessionId` VARCHAR(128) COLLATE utf8mb4_bin NULL,
    ADD COLUMN `firmwareStatus` ENUM('PAUSED', 'COMPLETED') NULL,
    ADD COLUMN `stopReason` VARCHAR(128) NULL,
    ADD INDEX `RotexTestResult_deviceId_firmwareSessionId_idx` (`deviceId`, `firmwareSessionId`),
    ADD CONSTRAINT `RotexTestResult_deviceId_firmwareSessionId_fkey` FOREIGN KEY (`deviceId`, `firmwareSessionId`)
        REFERENCES `RotexFirmwareSession`(`deviceId`, `sessionId`) ON DELETE RESTRICT ON UPDATE CASCADE;
