-- Раздел «Фильмы» принимает любые материалы: презентации, PDF, документы, аудио, видео и ссылки (Google Docs и т. п.)
ALTER TABLE films ADD COLUMN kind TEXT NOT NULL DEFAULT 'ppt';
ALTER TABLE films ADD COLUMN url TEXT NOT NULL DEFAULT '';
