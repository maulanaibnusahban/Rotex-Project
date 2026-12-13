ALTER TABLE `RomMeasurement` ADD COLUMN `targetAngle` DECIMAL(5, 2) NULL;

ALTER TABLE `RotexTestResult` ADD COLUMN `movement` ENUM('FLEXION', 'EXTENSION', 'ABDUCTION', 'ADDUCTION') NULL;

CREATE UNIQUE INDEX `TherapySession_appointment_record_key`
    ON `TherapySession`(`appointmentId`, `doctorId`, `patientId`, `isInitialAssessment`);

DROP INDEX `TherapySession_appointmentId_doctorId_patientId_key` ON `TherapySession`;
