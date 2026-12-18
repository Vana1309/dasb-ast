-- Run separately and commit before assigning the new enum label.
alter type public.app_role add value if not exists 'management';
