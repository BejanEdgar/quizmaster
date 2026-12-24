-- QuizMaster: rulați o singură dată în SSMS, cu un cont de administrator.
-- Creează o bază de test goală și un cont cu drepturi doar în ea.
-- IMPORTANT: schimbați parola și puneți aceeași parolă în mssql.config.json
IF DB_ID('QuizMasterSandbox') IS NULL CREATE DATABASE QuizMasterSandbox;
GO
IF SUSER_ID('quizmaster_runner') IS NULL
    CREATE LOGIN quizmaster_runner WITH PASSWORD = 'Schimba_Parola_123!', DEFAULT_DATABASE = QuizMasterSandbox;
GO
USE QuizMasterSandbox;
GO
IF USER_ID('quizmaster_runner') IS NULL CREATE USER quizmaster_runner FOR LOGIN quizmaster_runner;
ALTER ROLE db_datareader ADD MEMBER quizmaster_runner;
ALTER ROLE db_datawriter ADD MEMBER quizmaster_runner;
ALTER ROLE db_ddladmin ADD MEMBER quizmaster_runner;
GRANT EXECUTE TO quizmaster_runner;
GO
