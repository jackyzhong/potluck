-- Links made of words: /g/otter-lantern-maple-brave instead of a UUID.
--
-- The link is the only password a group has, so it has to be hard to guess.
-- Four words from a list of 2,048 give 2^44 (about 18 trillion) combinations,
-- and open_ledger() limits how often one visitor may be wrong.
--
-- The UUID stays the group's id everywhere else, and old links keep working:
-- the app forwards them. New groups get their words from the column's default,
-- so the release that is live when this is applied keeps working too. Apply it
-- before deploying the code that uses it.

create table public.link_words (
  n    smallint primary key check (n between 0 and 2047),
  word text not null unique check (word ~ '^[a-z]{3,8}$')
);

alter table public.link_words enable row level security;
revoke all on public.link_words from anon, authenticated;
grant select on public.link_words to service_role;

-- Exactly 2,048 words, so 11 random bits pick one with no word more likely than
-- another. Most are from BIP-39 (MIT licence), minus the ones nobody wants in a
-- group's link, plus food, plants and animals. Existing links don't depend on
-- this list, so words can be swapped, but there must always be 2,048.
insert into public.link_words (n, word)
select ord - 1, word
  from regexp_split_to_table(btrim($words$
ability able absent absorb access account achieve acid acorn acoustic acquire across act action
actor actress actual adapt add address adjust admit advance advice aerobic affair afford age
agent agree ahead aim air airport alarm album alert alien alley allow almond alone alpaca alpha
alter amateur amazing amber amount amused analyst anchor ancient angle animal ankle announce
annual answer antenna antique apology appear apple approve apricot april aqua arbor arch arctic
area arena argue arm armed army arrange arrive arrow art artist artwork ask aspect asset assist
assume athlete atlas atom attend attract auburn auction audit august aunt author auto autumn
average avocado avoid awake aware away awesome axis bacon badge badger bag bagel bagpipe bakery
balance balcony balloon balmy bamboo banana banjo banner bar barely bargain barley barrel base
basic basil basket beach beagle bean beauty beaver beef beetle behave believe belt bench benefit
berry best better bicycle bid bike bind biology birch bird birth biscuit bison blanket blast
bless blimp bliss bloom blossom blouse blue bluebell bluejay blur blush board boat bobcat boil
bonfire bonsai bonus book bookcase boost border borrow boss bottom boulder bounce bouquet box
bracket brain brand brass brave bread breeze breezy brick bridge brief bright bring brioche
brisk broccoli bronze brook broom brother brunch brush bubble bubbly bucket buckle buddy budget
buffalo bugle build bulb bundle bungalow bunny burger burrito burst bus busy butter buttery
button buyer buzz cabbage cabin cable cactus cake call calm camel camera camp campfire canal
canary candle candy canoe canopy canteen canvas canyon capable capital captain car caramel
carbon card cardinal cargo caribou carnival carpet carrot carry cart case cash cashew castle
casual cat catalog catch category caught cause caution cave cedar ceiling celery cello cement
census century cereal certain chair chalk champion change chapel chapter charge charm chase chat
check cheddar cheery cheese cheetah chef cherry chestnut chicken chief chimney chipmunk chirp
chive choice choose chorus chowder chuckle chunk churn cider cinnamon circle citizen citrus city
claim clam clap clarify clarinet claw clay clean clerk clever click client cliff climb clip
clock close cloth cloud clover clown club cluster clutch coach coast cobalt cobbler cocoa
coconut code coffee coil coin collect column combine come comet comfort comic common company
compass concert condor conduct confetti confirm connect control convince cook cookie cool copper
copy coral core corn correct cosmic cosmos cost cottage cotton couch country couple course
cousin cover coyote cozy cradle craft cram crane crater crawl crayon credit creek crescent crew
cricket crimson crisp critic cross crouch crouton crowd crown crucial cruise crunch crystal cube
culture cup cupboard cupcake curious current curry curtain curve cushion custom cute cycle
cymbal cypress daffodil dahlia daisy damp dance dapper daring dash dawn day dazzle deal decade
decide deer define defy degree delay deliver demand demise denim dentist depart deposit depth
deputy derive describe desert design desk detail detect develop device devote dewdrop diagram
dial diamond diary dice diesel diet differ digital dignity dilemma dimple dinner dinosaur direct
disagree disco display divert divide doctor document dog dogwood doll dolphin domain domino
donate donkey donor donut doodle door dose double doughnut dove draft dragon drama draw dream
dress drift drill drink drive drizzle drop drum dry duck dumpling dune dusk dutch duty dynamic
eager eagle early earn earth easel easily east easy echo eclipse ecology economy edge edit
educate effort egg eggnog elbow elder electric elegant element elephant elevator elite elm
embark ember embody embrace emerald emerge emotion employ empower empty emu enable enact end
endless endorse energy enforce engage engine enhance enjoy enlist enrich enroll ensure enter
entire entry envelope episode equal equip era erase erosion erupt escape essay essence estate
eternal ethics evidence evoke evolve example excess exchange excite exclude excuse exercise
exhibit exist exit exotic expand expect explain expose express extend extra eye eyebrow fabric
face faculty fade faint faith falcon fall fame family famous fan fancy fantasy farm fashion
feather feature february federal feed feel fence fern ferret ferry festival fetch few fiction
fiddle fiddler field fiesta fig figure file film filter final finch find fine finger finish
firefly firm first fish fit fitness fix fjord flag flame flamingo flannel flash flat flicker
flip float flock floor flora flower fluid flute fly foam focus fold follow fondue food foot
forest forget fork fortune forum forward fossil foster found fountain fox foxglove frame freckle
frequent fresh friend fringe frisbee frog front frost frosting frown frozen fruit fudge fuel fun
funny furnace future gadget gain galaxy gallery game garage garden garlic garment gas gate
gather gaze gazebo gecko general genius genre gentle genuine gesture geyser ghost giant gift
giggle ginger gingham giraffe give glacier glad glance glare glass glide glimpse globe gloom
glory glove glow glue gnome goat goblet gold goldfish gondola good goose gopher gospel govern
grab grace grain granola grant grape grass gravel gravity gravy great green grid griddle grocery
group grove grow grunt guard guava guess guide guitar gumdrop gusto gym habit half hammer
hammock hamster hand happy harmony harp harvest hat hawk hazelnut health heart heather hedgehog
height heirloom hello helmet help hen hero heron hibiscus hickory hidden high hiker hill hint
hire history hobby hockey hold holiday home honey honeybee hood hoodie hope hopeful horse host
hotel hover hub humble hummus hundred hungry hurdle hurry ice icon idea identify idle igloo
ignore image imitate immense immune impact impose improve impulse inch include income increase
index indicate indigo indoor industry inform inherit initial inkwell inner innocent input
inquiry insect inside inspire install intact interest invest invite involve iris iron island
isolate issue item ivory ivy jacket jade jaguar jamboree jar jasmine jazz jeans jelly jewel
jigsaw jingle job join joke jolly journey joy jubilee juice jump jungle junior juniper kangaroo
kayak kazoo keen kernel ketchup kettle key keyboard kimono kind kindred kingdom kit kitchen kite
kitten kiwi knee knock know koala lab label ladder ladybug lagoon lake lamp language lantern
laptop large lasagna later latin lattice laugh laundry lava lavender law layer leader leaf learn
leave lecture ledge left leg legal legend leisure lemon lend length lens lentil leopard lesson
letter lettuce level liberty library life lift light lilac lily lime limit linen link lion
liquid list little live lizard llama load lobster local lock locket logic lollipop long loop
lottery lotus loud lounge love loyal lucky luggage lullaby lumber lunar lunch lute luxury lynx
lyrics macaroni machine magenta magic magnet magnolia magpie mahogany mail main major make
mallard mallet mammal manage mandolin mango mansion mantis manual maple marble march margin
marigold marina marine market maroon marriage mascot mask mass master match material math matrix
matter maximum maze meadow mean meander measure meat mechanic medal media meerkat melody melon
melt memory mention menu mercy merge merit mermaid mesh message metal meteor method middle
midnight milk million mimic mimosa mind minimum minor mint minute miracle mirror mitten mix
mixed mixture mobile mocha model modify molasses moment monitor monster month moon moose moral
morning mosaic moss mother motion motor mountain mouse move movie muffin mulberry multiply
museum mushroom music mustard mutual myself mystery myth nacho name napkin narrow narwhal nation
nature navy near neck nectar need nephew nest net network neutral news nice night nightcap
nimble noble noise nominee noodle normal north nose notable note nothing notice nougat novel
number nurse nutmeg oak oasis oatmeal object oblige observe obtain obvious occur ocean ocelot
october octopus offer office oil okay olive olympic omelet omit onion online onyx opal open
opera opinion oppose option orange orbit orca orchard order ordinary oregano orient origami
original ostrich otter outdoor outer output outside oval oven owner oxygen oyster ozone paddle
paella page paisley palace palm pancake panda panel panther papaya paper paprika parade parent
park parrot parsley party pass pasta pastel pastry patch path patient patio patrol pattern pause
pave payment peace peach peanut pear peasant pebble pecan pelican pen pencil penguin peony
people pepper perfect permit person pesto pet petal petunia phone photo phrase physical piano
piccolo pickle picnic picture pigeon pillow pilot pinecone pink pinwheel pioneer pipe pitch
pizza place plaid planet plastic plate play please pledge pluck plug plum plume plunge plush
poem poet point polar pomelo pond pony pool popcorn poppy popular porridge portion position
possible post postcard potato pottery powder power practice praise predict prefer prepare
present pretty pretzel prevent price pride primary print priority prism private prize process
produce profit program project promote proof property prosper protect proud provide public
pudding puffin pull pulp pulse pumpkin pupil puppy purchase purity purpose purse push put puzzle
pyramid quail quality quantum quarter quartz question quiche quick quill quilt quinoa quit quiz
quote rabbit raccoon race rack radar radio radish rail rain raise raisin rally ramp ranch random
range rapid rare rate rather raven ravioli raw ready real reason rebuild recall receive recipe
record recycle reduce redwood reef reflect reform refuse region regret regular relax release
relief relish rely remain remember remind remove render renew rent reopen repair repeat replace
report require rescue resemble resist resource response result retire return reunion reveal
review reward rhythm ribbon rice rich ride ridge right rigid ring ripple risotto rival river
road roast robin robot robust rocket romance roof rookie room rose rosemary rotate rough round
route royal rubber ruby rug rule rumba run runway rural saddle safe saffron sage sail salad
salmon salon salsa salt salute sample sand sandal sapphire sardine satchel satisfy sauce save
say scale scallop scan scarf scarlet scatter scene scheme school science scissors scone scorpion
scout scrap screen script scrub sea seagull seahorse search seashell season seat seaweed second
secret section security seed seek segment select sell seminar senior sense sentence sequoia
series service sesame session settle setup seven shadow shallow shamrock share shed shell
sherbet sheriff shield shift shimmer shine ship shiver shoe shop short shoulder shrimp shrug
shuffle shy sibling side sienna sign silent silk silly silver similar simple sing siren sister
situate six size skate sketch ski skill skirt skylark sleep slide slight slogan slot slow small
smart smile smoke smooth snack snake snap snow snowdrop snowman soap soccer social sock soda
soft solar solid solution solve someone song songbird sorbet sort soul sound soup source south
space spare sparkle sparrow spatial spatula speak special speed spell spend sphere spice spider
spike spin spinach spirit split sponsor spoon sport spot spray spread sprig spring sprinkle
sprout spruce square squash squirrel stable stadium staff stage stamp stand starfish starling
start state stay steak stem step stereo stick still stock stone stork stove strategy street
strong strudel student style subject submit subway success sudden sugar suggest suit summer sun
sunbeam sundial sunny sunrise sunroom sunset super supply supreme sure surface surge surprise
surround survey sustain swamp swan swap swarm sweet swift swim swing switch sycamore symbol
syrup system table tackle taco tag talent talk tango tank tape target task taste tattoo teach
teacup teal team teapot tell tenant tennis tent term terrace test text thank theory thicket
thimble thistle three thrive throw thunder thyme ticket tide tiger tilt timber time tinsel tiny
tissue title toast toddler together token tomato tone tool top topaz topic topple torch tortilla
tortoise toss total toucan tourist tower town toy track trade traffic train transfer travel tray
treasure treat tree trellis trend trial tribe trick trim trip trombone trophy truck true truffle
truly trumpet trust truth try tube tugboat tuition tulip tumble tuna tundra tunnel turkey turn
turnip turtle tuxedo twig twilight twin twinkle twist type typical ukulele umbrella unaware
uncle uncover unfold uniform unique unit universe unknown unlock unusual unveil update upgrade
uphold upset urban urge useful utility vacant vacuum vague valid valley valve van vanilla vanish
vapor various vast vault vehicle velvet vendor venture venue verb verdant verify version vessel
veteran viable vibrant victory video view village vintage violin virtual visa visit vista visual
vital vivid vocal voice volcano volume voyage waffle wage wagon walk wall walnut walrus waltz
wander warm wash waste water wave wealth wear web wedding weekend welcome west wheat wheel
whimsy whip whisker whisper whistle wicker wide width wild willow win windmill window wine wing
wink winner winter wire wisdom wise wish witness wolf wombat wonder wood woodland woodwind wool
woolly word work world worth wrap wren wrestle wrist yam yard yarn year yodel yogurt yonder
young zebra zeppelin zero zesty zigzag zinnia zone zoo zucchini
$words$, E' \n'), '\s+') with ordinality as w(word, ord);

create function public.new_ledger_slug()
returns text
language sql
volatile
security invoker
set search_path = ''
as $$
  -- gen_random_uuid() is cryptographically random, which random() is not. The
  -- first 12 hex digits of a version 4 UUID are all random; 11 make 44 bits.
  with dice as materialized (
    select ('x' || left(replace(gen_random_uuid()::text, '-', ''), 11))::bit(44) as bits
  )
  select string_agg(w.word, '-' order by i)
    from dice
   cross join generate_series(0, 3) as i
    join public.link_words w on w.n = substring(dice.bits from i * 11 + 1 for 11)::integer;
$$;

alter table public.ledgers add column slug text;
update public.ledgers set slug = public.new_ledger_slug() where slug is null;
alter table public.ledgers
  alter column slug set default public.new_ledger_slug(),
  alter column slug set not null,
  add constraint ledgers_slug_check check (slug ~ '^[a-z]+(-[a-z]+){3}$');

-- Links are looked up by their letters alone, so typing one without hyphens
-- works. Unique on the same thing, or two links could mean the same letters.
create unique index ledgers_slug_letters_key on public.ledgers (replace(slug, '-', ''));

-- Open a group by its link. p_letters is the link in lower case with everything
-- but the letters removed. p_bucket is the rate limit a wrong guess counts
-- against (see take_tokens).
--
-- Returns { "wait": seconds, "group": as load_ledgers() or null }. Someone who
-- has guessed wrong too often is told to wait before anything is looked up, so
-- the answer doesn't give away whether this guess was right.
create function public.open_ledger(p_letters text, p_bucket jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_wait double precision;
  v_id   uuid;
begin
  select (1 - r.tokens) * (p_bucket ->> 'refill_seconds')::double precision
         - extract(epoch from clock_timestamp() - r.updated_at)
    into v_wait
    from public.rate_limits r
   where r.key = p_bucket ->> 'key';
  if v_wait > 0 then
    return jsonb_build_object('wait', ceil(v_wait), 'group', null);
  end if;

  select l.id into v_id from public.ledgers l where replace(l.slug, '-', '') = p_letters;
  if v_id is null then
    return jsonb_build_object('wait', public.take_tokens(jsonb_build_array(p_bucket)), 'group', null);
  end if;

  return jsonb_build_object('wait', 0, 'group', public.load_ledgers(array[v_id]) -> 0);
end;
$$;

-- create_ledger() also returns the new link. Otherwise unchanged.
create or replace function public.create_ledger(
  p_title         text,
  p_emoji         text,
  p_base_currency text,
  p_members       text[]
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ledger_id  uuid;
  v_creator_id uuid;
  v_now        timestamptz := now();
begin
  if length(trim(coalesce(p_title, ''))) = 0 then
    raise exception 'title is required' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_emoji, ''))) = 0 then
    raise exception 'emoji is required' using errcode = '22023';
  end if;
  if coalesce(array_length(p_members, 1), 0) = 0 then
    raise exception 'at least one member is required' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_members) m where length(trim(coalesce(m, ''))) = 0) then
    raise exception 'member names cannot be blank' using errcode = '22023';
  end if;

  insert into public.ledgers (title, emoji, base_currency)
  values (trim(p_title), trim(p_emoji), p_base_currency)
  returning id into v_ledger_id;

  insert into public.users (ledger_id, name, is_placeholder, created_at)
  select v_ledger_id,
         trim(m.name),
         true,
         v_now + ((m.ord - 1) * interval '1 millisecond')
    from unnest(p_members) with ordinality as m(name, ord)
   order by m.ord;

  select u.id
    into v_creator_id
    from public.users u
   where u.ledger_id = v_ledger_id
   order by u.created_at asc, u.id asc
   limit 1;

  return jsonb_build_object(
    'ledger_id', v_ledger_id,
    'creator_user_id', v_creator_id,
    'slug', (select l.slug from public.ledgers l where l.id = v_ledger_id)
  );
end;
$$;

revoke execute on function public.new_ledger_slug() from public, anon, authenticated;
grant execute on function public.new_ledger_slug() to service_role;
revoke execute on function public.open_ledger(text, jsonb) from public, anon, authenticated;
grant execute on function public.open_ledger(text, jsonb) to service_role;
