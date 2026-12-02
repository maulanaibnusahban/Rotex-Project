ALTER TABLE `TherapySession` ADD COLUMN `speed` VARCHAR(80) NULL;

CREATE TABLE `TherapySessionMovement` (
    `sessionId` CHAR(36) NOT NULL,
    `movement` ENUM('FLEXION', 'EXTENSION', 'ABDUCTION', 'ADDUCTION') NOT NULL,

    PRIMARY KEY (`sessionId`, `movement`),
    CONSTRAINT `TherapySessionMovement_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `TherapySession`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
