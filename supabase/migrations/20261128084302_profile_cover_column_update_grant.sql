GRANT UPDATE (cover_image_path)
ON TABLE public.profiles
TO authenticated;

NOTIFY pgrst, 'reload schema';
