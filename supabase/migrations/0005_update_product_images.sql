-- ============================================================================
-- STEP 4A-2 — real product photos (the owner's own, converted to WebP).
--
-- Replaces the temporary placeholder images (which reused the Step 1 landing
-- photos) with the real shots: the labelled bag, five bags together, and a
-- pile of fried omena on a wooden board.
--
-- Files live in /public/images/products (committed with the app):
--   fried-omena-1.webp + fried-omena-1-800.webp   (labelled bag on a board)
--   fried-omena-2.webp + fried-omena-2-800.webp   (five bags together)
--   fried-omena-3.webp + fried-omena-3-800.webp   (pile of fried omena)
--
-- The full files keep the photos' own 1200px width (never upscaled); the
-- -800 variants serve phones.
--
-- Idempotent: a plain UPDATE by slug — re-running it is safe. NOTE: it
-- resets the photo list to exactly these three entries, so custom photos
-- added later in 4B would be overwritten by a re-run.
-- ============================================================================

update public.products
set images = '[
  {
    "src": "/images/products/fried-omena-1.webp",
    "srcMobile": "/images/products/fried-omena-1-800.webp",
    "alt": "A clear bag of Lake Flavour fried omena standing on a wooden board"
  },
  {
    "src": "/images/products/fried-omena-2.webp",
    "srcMobile": "/images/products/fried-omena-2-800.webp",
    "alt": "Five clear bags of Lake Flavour fried omena arranged on a wooden board"
  },
  {
    "src": "/images/products/fried-omena-3.webp",
    "srcMobile": "/images/products/fried-omena-3-800.webp",
    "alt": "A pile of Lake Flavour fried omena on a wooden serving board"
  }
]'::jsonb
where slug = 'fried-omena';
