ALTER TABLE `TherapySession`
    ADD COLUMN `isInitialAssessment` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `symptomOnset` VARCHAR(160) NULL,
    ADD COLUMN `triggerHistory` TEXT NULL,
    ADD COLUMN `affectedActivities` TEXT NULL;
