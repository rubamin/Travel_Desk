-- ==========================================================
-- Group Booking: per-traveler Frequent Flyer Number and Passport
-- Number on tbl_travel_request_members, so Step 2 / Step 3 can collect
-- these for every traveler in the group (not just the requester).
-- Run AFTER 019_add_group_booking_members.sql. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF COL_LENGTH('tbl_travel_request_members', 'frequent_flyer_number') IS NULL
    ALTER TABLE tbl_travel_request_members ADD frequent_flyer_number VARCHAR(100) NULL;
GO

IF COL_LENGTH('tbl_travel_request_members', 'passport_number') IS NULL
    ALTER TABLE tbl_travel_request_members ADD passport_number VARCHAR(50) NULL;
GO
