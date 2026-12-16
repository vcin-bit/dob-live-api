-- Photos, videos and documents could be opened by anyone holding the file address, and
-- anyone on the internet could upload into the photo buckets. The API now hands out
-- time-limited signed links (lib/mediaUrls.js) and does every upload itself with the
-- service key, so the buckets are made private and the open upload policies removed.

update storage.buckets
   set public = false
 where id in ('patrol-media', 'documents', 'incident-reports', 'log-photos');

drop policy if exists "Allow public uploads to log-photos" on storage.objects;
drop policy if exists "patrol-media authenticated upload" on storage.objects;
drop policy if exists "Authenticated users can upload documents" on storage.objects;
drop policy if exists "Authenticated users can delete documents" on storage.objects;
