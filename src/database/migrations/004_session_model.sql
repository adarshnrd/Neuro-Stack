-- ============================================================================
-- Project NeuroStack — Per-session model selection
-- Run this in the Supabase SQL Editor after 003_session_folder.sql
--
-- Each chat session can have a selected AI model / provider override
-- (e.g. 'auto', 'gemini', 'groq', 'nvidia', 'nvidia_ultra').
-- ============================================================================

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS model text;
