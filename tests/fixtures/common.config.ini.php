; <?php exit; ?> DO NOT REMOVE THIS LINE
; Retain the same PHP execution guard as production configuration.
; Exercise Matomo's real common-settings section rather than a synthetic INI parser.
[General]
; Keep the test installation under the production image-update policy.
enable_auto_update = 0
; Match the image default so reports are archived by the scheduled service.
enable_browser_archiving_triggering = 0
; A non-default language proves common configuration is read before a local override is set.
default_language = en
; This initial marker must change after atomic replacement of the directory-mounted file.
action_title_category_delimiter = "first"
