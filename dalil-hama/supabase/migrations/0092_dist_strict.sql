-- دليل حماة — المسافة null عند غياب أحد الموقعين (least يتجاهل null فكانت تظهر 20,015 كم). آمن للإعادة.
alter function darb.dist(float8, float8, float8, float8) strict;
alter function shahn.dist(float8, float8, float8, float8) strict;
notify pgrst, 'reload schema';
