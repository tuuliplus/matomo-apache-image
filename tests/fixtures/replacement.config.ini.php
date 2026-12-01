; <?php exit; ?> DO NOT REMOVE THIS LINE
; Retain the PHP execution guard when replacing the mounted configuration atomically.
; Use the same section so the test isolates changed settings rather than section handling.
[General]
; Preserve image-managed updates while testing a host configuration replacement.
enable_auto_update = 0
; Keep this common value unchanged to verify that the saved local language still wins.
default_language = en
; The new marker proves the container reads the replacement inode through the directory mount.
action_title_category_delimiter = "replacement"
