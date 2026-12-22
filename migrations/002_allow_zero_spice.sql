ALTER TABLE dishes DROP CONSTRAINT IF EXISTS dishes_spice_level_check;
ALTER TABLE dishes ADD CONSTRAINT dishes_spice_level_check CHECK (spice_level BETWEEN 0 AND 5);
