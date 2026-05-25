Optional: drop 7 hero strip photos here as JPG, named 1.jpg through 7.jpg.
Recommended: monochrome/sepia portraits, square crops, ~600×600px.

Then in public/styles.css, uncomment and adjust:

  .photo-strip .frame:nth-child(1) { background-image: url(/hero/1.jpg); }
  .photo-strip .frame:nth-child(2) { background-image: url(/hero/2.jpg); }
  ... etc up to nth-child(7)
