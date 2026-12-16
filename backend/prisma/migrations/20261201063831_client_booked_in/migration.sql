-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "bookedIn" TEXT NOT NULL DEFAULT 'VTT';

-- Only the two places a client's time can be booked in.
ALTER TABLE "Client" ADD CONSTRAINT "Client_bookedIn_check" CHECK ("bookedIn" IN ('VTT', 'TEMPO'));
