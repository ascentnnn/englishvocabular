-- Открытая регистрация: все ожидавшие заявки становятся активными; approved = 0 теперь значит «заблокирован»
UPDATE users SET approved = 1 WHERE approved = 0;
