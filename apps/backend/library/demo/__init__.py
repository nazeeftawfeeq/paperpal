"""
The public demo account's library: its papers, sample annotations, notebook and AI conversation.

- ``content.py``: what the demo holds (the papers, where to get them, and what is marked in them).
- ``geometry.py``: finds a phrase on a PDF page and returns its rects in page space.
- ``seed.py``: ``seed_demo_library`` (downloads and processes the papers, run by
  ``manage.py seed_demo``) and ``reset_demo_content`` (puts the sample annotations back,
  run nightly by ``tasks.reset_demo_account``; no AI calls).
"""
