; <?php exit; ?> DO NOT REMOVE THIS LINE
; The first line prevents accidental PHP execution from disclosing the remaining INI.
; Mount this file's parent directory; a file-only bind mount can retain a replaced inode.

; Apply these common defaults before Matomo's persistent, installation-specific settings.
[General]
; Replace application code through image updates, not the web-based code downloader.
enable_auto_update = 0
; Use the scheduled archive service instead of browser-triggered archiving.
enable_browser_archiving_triggering = 0
