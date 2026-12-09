-- Самостоятельная регистрация: новые аккаунты ждут подтверждения администратора
ALTER TABLE users ADD COLUMN approved INTEGER NOT NULL DEFAULT 1;
