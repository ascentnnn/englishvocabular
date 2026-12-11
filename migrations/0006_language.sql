-- Немецкий словарь: у каждой записи свой язык. Всё, что было раньше, — английское.
ALTER TABLE words ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE words ADD COLUMN gender TEXT NOT NULL DEFAULT '';
ALTER TABLE words ADD COLUMN plural TEXT NOT NULL DEFAULT '';
ALTER TABLE sets ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE rules ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE folders ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE films ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
CREATE INDEX IF NOT EXISTS idx_words_user_lang ON words(user_id, lang);
CREATE INDEX IF NOT EXISTS idx_sets_user_lang ON sets(user_id, lang);
CREATE INDEX IF NOT EXISTS idx_rules_user_lang ON rules(user_id, lang);
CREATE INDEX IF NOT EXISTS idx_folders_user_lang ON folders(user_id, lang);
CREATE INDEX IF NOT EXISTS idx_films_user_lang ON films(user_id, lang);
