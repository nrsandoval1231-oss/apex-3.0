#!/usr/bin/env bash
# Generates the Apex prototype image set via Higgsfield and converts to web JPGs.
# Usage: bash scripts/gen-images.sh [start_index]
set -u
export PATH="$HOME/.local/bin:$PATH"
cd "$(dirname "$0")/.."
OUT=public/media
mkdir -p "$OUT/projects" "$OUT/articles" "$OUT/pools"

STYLE="West Texas South Plains setting, editorial architecture magazine photography, calm premium mood, limestone and drought-tolerant grasses, no tropical plants, no palm trees, no text, no watermark"

# name|model|aspect|prompt
MANIFEST=(
"hero-dusk|soul_location|16:9|Cinematic dusk photograph of a modern custom swimming pool in a West Texas backyard, strong architectural composition, warm underwater pool lighting glowing against deep blue twilight sky, limestone coping, dark charcoal modern ranch home behind, still water with subtle reflections, no people, $STYLE"
"plan-concept|gpt_image_2|16:9|Architectural site plan drawing of a modern backyard pool environment, top-down orthographic view, fine ink linework on warm off-white paper, hand-drafted style with pool outline, coping lines, pavilion, planting zones and dimension marks, muted sage green and charcoal ink, no photorealism, no text labels"
"planner-preview|soul_location|4:3|Overhead still life of a landscape architect's table: tablet showing a backyard pool concept, limestone and tile material samples, rolled drawings, warm window light, $STYLE"
"about-studio|soul_location|21:9|Wide photograph of a small design-and-build studio workbench with architectural drawings, pool tile and stone samples laid out, warm morning light through a window, no people, $STYLE"
"projects/courtyard-hero|soul_location|4:3|Compact modern courtyard pool at dusk in an established Lubbock Texas neighborhood, flush limestone pavers, cedar and steel shade structure over dining terrace, sheer water wall glowing, intimate private courtyard, no people, $STYLE"
"projects/courtyard-detail|soul_location|3:2|Close detail of a sheer descent water wall spilling into a dark tiled modern pool at dusk, charcoal glass tile, water sheeting over stone, shallow depth of field, $STYLE"
"projects/caprock-hero|soul_location|16:9|Infinity edge swimming pool on open acreage near Wolfforth Texas at golden hour, waterline merging with the flat South Plains horizon, linear fire feature glowing, modern ranch architecture, dramatic big sky, no people, $STYLE"
"projects/caprock-kitchen|soul_location|3:2|Outdoor kitchen under a deep roof overhang beside a modern pool terrace at dusk, steel grill island with porcelain counters, warm task lighting, West Texas ranch style, no people, $STYLE"
"projects/caprock-before|soul_location|16:9|Bare graded construction lot on open West Texas prairie, bare soil with survey stakes and string lines, flat horizon, late afternoon light, no buildings, no people, documentary photograph"
"projects/pavilion-hero|soul_location|16:9|Family backyard pool in an established Lubbock Texas neighborhood at dusk, deep covered cedar pavilion with outdoor kitchen, warm architectural lighting, tanning ledge, mature trees, no people, $STYLE"
"projects/pavilion-lifestyle|soul_location|3:2|Candid unposed lifestyle scene at a covered backyard pavilion at dusk, a few adults seen from behind gathered at an outdoor kitchen counter, soft silhouettes, warm light, pool in foreground out of focus, natural documentary feel, $STYLE"
"projects/limestone-hero|soul_location|16:9|Minimal architectural pool beside a modern limestone and glass home near Shallowater Texas at blue hour, flush spa, precise sawn limestone coping casting crisp shadow lines, underwater lights on, restrained composition, no people, $STYLE"
"projects/compact-hero|soul_location|16:9|Small fiberglass pool with wide tanning ledge in a new suburban West Texas backyard, two in-water loungers, shade sails on steel posts, cedar equipment screen, midday clear light, no people, $STYLE"
"projects/compact-detail|soul_location|3:2|Close view of in-water loungers on a shallow tanning ledge of a small suburban pool, clear water over light grey gelcoat, shade sail edge visible, crisp daylight, no people, $STYLE"
"projects/lappool-hero|soul_location|16:9|Long linear lap pool beside layered natural garden planting in Lubbock Texas, early morning light, stacked stone raised bond beam, bluestone coping, mist-free calm water, no people, $STYLE"
"projects/lappool-before|soul_location|16:9|Dated 1980s kidney shaped backyard pool with cracked concrete deck and faded plaster, overcast flat light, slightly neglected but tidy, documentary photograph, no people"
"detail-coping|soul_location|3:2|Extreme close-up of sawn limestone pool coping meeting perfectly still water, crisp eased edge, late warm light raking across the stone texture, $STYLE"
"detail-tile|soul_location|3:2|Close-up of hand-glazed ceramic waterline pool tile at the water surface, subtle color variation, gentle ripple reflections, $STYLE"
"detail-fire|soul_location|3:2|Linear gas fire feature glowing beside a modern pool at dusk, flames reflecting on dark water, masonry wind wall, $STYLE"
"detail-light|soul_location|3:2|Underwater pool light washing across a dark pebble pool finish at night, soft gradient of light in water, abstract and calm, $STYLE"
"detail-stone|soul_location|3:2|Close-up of stacked limestone veneer on a raised pool bond beam, tight mortar joints, warm side light, $STYLE"
"detail-water|soul_location|3:2|Clear turquoise pool water over a light grey finish at midday, gentle caustic light patterns, minimal abstract composition, $STYLE"
"articles/cost-hero|soul_location|16:9|Swimming pool under construction in West Texas, steel rebar framework of a concrete pool shell, excavated red-brown earth, construction honesty, late afternoon, no people, documentary photograph"
"articles/materials-hero|soul_location|16:9|Two pool construction methods side by side concept photograph: formed concrete pool shell with rebar and a white fiberglass pool shell being lowered by crane, West Texas backyard, clear daylight, documentary style, no people"
"articles/timeline-hero|soul_location|16:9|Architectural pool plan drawings on a table beside a tablet showing a 3D pool rendering, pencils and scale ruler, warm desk lamp light, no people, $STYLE"
"pools/concrete-hero|soul_location|16:9|Geometric concrete swimming pool with raised spa and limestone coping at dusk, clean architectural lines, West Texas modern home, no people, $STYLE"
"pools/fiberglass-hero|soul_location|16:9|White fiberglass pool shell being lowered by crane into a prepared excavation in a suburban West Texas backyard, clear morning light, documentary construction photograph, no people visible"
"pools/renovation-hero|soul_location|16:9|Beautifully renovated backyard pool with fresh dark plaster and new stacked stone bond beam, Lubbock Texas garden setting, morning light, no people, $STYLE"
"pools/outdoor-hero|soul_location|16:9|Covered outdoor living room and kitchen beside a modern pool at evening, deep shade structure, warm lighting layers, West Texas limestone and cedar, no people, $STYLE"
)

START=${1:-0}
for i in "${!MANIFEST[@]}"; do
  [ "$i" -lt "$START" ] && continue
  IFS='|' read -r name model aspect prompt <<< "${MANIFEST[$i]}"
  target="$OUT/$name.jpg"
  if [ -s "$target" ]; then echo "SKIP $name (exists)"; continue; fi
  echo "=== [$i] $name ($model)"
  json=$(higgsfield generate create "$model" --prompt "$prompt" --aspect_ratio "$aspect" --wait --wait-timeout 8m --json 2>&1)
  url=$(echo "$json" | grep -oE '"result_url": *"[^"]+"' | head -1 | sed 's/.*: *"//;s/"//')
  if [ -z "$url" ]; then echo "FAIL $name"; echo "$json" | tail -3; continue; fi
  tmp=$(mktemp --suffix=.png)
  curl -fsSL "$url" -o "$tmp" && ffmpeg -y -loglevel error -i "$tmp" -q:v 3 "$target" && echo "OK $target" || echo "CONVERT-FAIL $name"
  rm -f "$tmp"
done
echo "DONE"
