CREATE TABLE IF NOT EXISTS training_clip_posters (
    media_id uuid PRIMARY KEY REFERENCES training_clip_media(id),
    jpeg bytea NOT NULL CHECK (octet_length(jpeg) BETWEEN 1 AND 150000)
);
