-- Sites are listed by name within a dataset; this index reads one page in order instead of
-- sorting every site in the dataset.
CREATE INDEX places_name ON places(dataset_id,name,id);
