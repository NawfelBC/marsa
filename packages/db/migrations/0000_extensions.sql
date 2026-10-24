-- Extensions used across the data model: pgvector for knowledge embeddings (D32, >= 0.8 for
-- hnsw.iterative_scan) and pg_trgm for global search (05-data-model additions).
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
