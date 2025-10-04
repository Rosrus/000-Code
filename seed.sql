-- Seed data for local development
INSERT OR IGNORE INTO users (id, username, password_hash, role, credits)
VALUES
  (1, 'admin', '96cae35ce8a9b0244178bf28e4966c2ce1b8385723a96a6b838858cdd6ca0a1e', 'admin', 0),
  (2, 'user', '96cae35ce8a9b0244178bf28e4966c2ce1b8385723a96a6b838858cdd6ca0a1e', 'user', 10);

INSERT OR IGNORE INTO services (id, name, description, type, price)
VALUES
  (1, 'Безплатна консултация', 'Кратка консултация с основни съвети.', 'free', 0),
  (2, 'Дихателни упражнения', 'Серия от дихателни упражнения за релаксация.', 'free', 0),
  (3, 'Персонален план за терапия', 'Индивидуален план, изготвен от специалист.', 'paid', 5),
  (4, 'Онлайн сесия с терапевт', '30-минутна онлайн сесия с лицензиран терапевт.', 'paid', 8);
