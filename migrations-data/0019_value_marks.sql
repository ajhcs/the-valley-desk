-- What the publisher or the loader says about a value's quality, such as unreliable, preliminary,
-- modeled or calculated. It describes the value and is no part of its key, so a marked year stays in
-- the same series as its neighbours. Several marks are joined with ' · '.
ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT '';
ALTER TABLE observations_incoming ADD COLUMN marks TEXT NOT NULL DEFAULT '';
ALTER TABLE commons_value_versions ADD COLUMN marks TEXT NOT NULL DEFAULT '';
