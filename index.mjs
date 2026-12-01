import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
const container = d3.select("#container");

// Declare the chart dimensions and margins.
const models = await d3.csv("models.csv");

const width = Math.max(window.innerWidth, 2600) - 40;
// height scales with model count (~30px vertical room per model) so labels
// don't stack on each other in the dense 2023-2026 era; browsers scroll.
const height = Math.max(window.innerHeight, models.length * 30) - 40;
const marginTop = 20;
const marginRight = 80;
const marginBottom = 20;
const marginLeft = 40;
const textLabelOffset = 10;

const prepped_models = models
    .map(d => {
        d.publish_date_obj = new Date(d.publish_date);
        if (d.num_citations > 0) {
            d.radius = Math.max(4, Math.sqrt(5 * Math.log(d.num_citations)))
        } else {
            d.radius = 3
        }
        return d
    });

const stratify = d3.stratify()
    .id((d) => d.name)
    .parentId((d) => d.predecessor_name);
const root = stratify(prepped_models);

const nodes = root.descendants();
const links = root.links();
const max_depth = d3.max(nodes, d => d.depth);

// fix positions to spread out the tree branches
// Layout strategy for dense data: every lineage family gets its own horizontal
// band, and models inside a chain are staggered across rows (by chain depth +
// name hash) so models released on the same date don't share label rows.
const root_y = (height / 2) + 120;
root.fy = root_y;

// deterministic stagger: pseudo-shuffle each node into one of `staggerRows` rows
const staggerRows = 7;
const staggerHash = s => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
};

const trees = root.children;
// keep the map body clear of the two-column legend up top
const bandAreaTop = marginTop + 320;
const bandRegion = height - bandAreaTop - marginBottom - 20;
const bandHeight = bandRegion / trees.length;
trees.forEach((tree, i) => {
    const bandCenter = bandAreaTop + (i + 0.5) * bandHeight;
    tree.fy = bandCenter;
    tree.descendants().forEach(d => {
        const row = (d.depth * 3 + staggerHash(d.data.name) % 97) % staggerRows;
        d.target_y = bandCenter + (row - (staggerRows - 1) / 2) * (bandHeight / (staggerRows + 1));
    });
});

// Declare the x (horizontal position) scale.
const scale_x = d3.scaleUtc()
    .domain(d3.extent(prepped_models, d => d.publish_date_obj))
    .range([marginLeft, width - marginRight]);

const _publishers = Array.from(new Set(prepped_models.map(d => d.publisher)));
const publishers_with_num_models = _publishers
    .map(publisher => {
        const num_models = prepped_models.filter(d => d.publisher === publisher).length;
        return {
            publisher,
            num_models
        }
    })
    .sort((a, b) => b.num_models - a.num_models);
const publishers = publishers_with_num_models.map(d => d.publisher);
const color_scale = d3.scaleOrdinal(d3.schemeTableau10).domain(publishers); 
const publisher_css_class_map = {};
publishers.forEach((publisher) => {
    publisher_css_class_map[publisher] = publisher.replace(/\W+/g, "-").toLowerCase()
});

const years = d3.range(
    d3.min(prepped_models, d => d.publish_date_obj).getFullYear(),
    d3.max(prepped_models, d => d.publish_date_obj).getFullYear() + 1
)
.filter(y => y > 2018);

// ~0.62em average glyph advance at the 16px default SVG font size, per side,
// +12px breathing room so label BOUNDS (not circle edges) never touch
const labelRadius = name => Math.max(32, name.length * 16 * 0.62 / 2 + 12)

const simulation = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links).id((d) => d.name).distance(30).strength(0.3))
    .force("charge", d3.forceManyBody().strength(-500))
    .force("collide", d3.forceCollide().radius(d => labelRadius(d.data.name)).strength(3).iterations(2))
    // x pinning loosened 10 -> 1.2: keeps models near their release-date column
    // but lets same-date models fan out horizontally instead of welding into
    // one unreadable pile (that was the source of the label pile-ups).
    .force("x", d3.forceX(d => scale_x(d.data.publish_date_obj)).strength(1.2))
    .force("y", d3.forceY(d => !!d.target_y ? d.target_y : height / 2).strength(d => 0.05 * (max_depth + 1 - d.depth)));

// Converge the layout before painting: burn 300 ticks synchronously (deterministic
// on every device, including headless screenshots), then paint once from the settled
// positions below. Dragging restarts the sim, so live nudging still works.
for (let i = 0; i < 300; i++) simulation.tick();
simulation.stop();

// Create the SVG container.
const svg = d3.create("svg")
    .attr("width", width)
    .attr("height", height)
    .attr("viewBox", [10, 10, width, height])
    .attr("style", "max-width: 100%; height: auto;");

// Append links.
const link = svg.append("g")
    .attr("stroke", "#aaaaaa")
    .selectAll("line")
    .data(links)
    .join("line")
    .attr("stroke-width", d => {
        const num_descendents = d.target.descendants().length;
        return Math.max(Math.log(num_descendents), 1);
    });

 // Append nodes.
 const node = svg.append("g")
    .attr("class", "node")
    .selectAll("g")
    .data(nodes)
    .enter()
    .append("g")
    .call(dragHandler(simulation));

node.append("circle")
    .attr("fill", d => color_scale(d.data.publisher))
    .attr("r", d => d.data.radius)
    .attr("stroke", d => d.data.is_free_commercial_use === "Y" ? "#444444" : "none")
    .attr("stroke-width", "3")
    .on("mouseover", handleMouseOver)
    .on("mouseout", handleMouseOut);

node.append("a")
    .attr("xlink:href", d => d.data.publish_url)
    .attr("target", "_blank")
    .append("text")
    .attr("class", d => `node-text ${publisher_css_class_map[d.data.publisher]}`)
    .attr("dy", -textLabelOffset)
    .attr("text-anchor", "middle")
    .attr("text-decoration", d => !!d.data.publish_url ? "underline" : "none")
    .text(d => d.data.name)
    .on("mouseover", handleMouseOver)
    .on("mouseout", handleMouseOut);

// Add the x-axis.
svg.append("g")
    .attr("transform", `translate(0,${height - marginBottom})`)
    .call(d3.axisBottom(scale_x))
    .selectAll("text")
    .style("font-size", "22px");

// Add a legend
// two-column legend so the growing publisher list doesn't cover half the map
const legendCols = publishers_with_num_models.length > 14 ? 2 : 1
const legendColWidth = 240
const legend = svg.append("g")
    .attr("class", "legend")
    .attr("transform", `translate(${marginLeft}, ${marginTop})`)  // Moved to upper left
    .selectAll("g")
    .data(publishers_with_num_models)
    .enter().append("g")
    .attr("transform", (d, i) => `translate(${(i % legendCols) * legendColWidth}, ${Math.floor(i / legendCols) * 20})`);

// legend color blocks
legend.append("rect")
    .attr("width", 18)
    .attr("height", 18)
    .attr("fill", d => color_scale(d.publisher));

// legend text
legend.append("text")
    .attr("x", 24)
    .attr("y", 9)
    .attr("class", "legend-text")
    .attr("dy", "0.35em")
    .text(d => {
        const publisher = d.publisher;
        const num_models = d.num_models;
        if (num_models > 1) {
            return `${publisher} (${num_models})`
        } else {
            return publisher
        }
    })
    .on("mouseover", function(_, d) {
        svg.selectAll(`.node-text.${publisher_css_class_map[d.publisher]}`)
            .style("font-weight", "bold");
    })
    .on("mouseout", function(_, d) {
        svg.selectAll(`.node-text.${publisher_css_class_map[d.publisher]}`)
            .style("font-weight", "normal");
    });

const verticalLines = svg.append("g")
    .attr("class", "vertical-lines");
years.forEach(year => {
    verticalLines.append("line")
        .attr("x1", scale_x(new Date(year, 0, 1)))
        .attr("y1", marginTop)
        .attr("x2", scale_x(new Date(year, 0, 1)))
        .attr("y2", height - marginBottom)
        .attr("stroke", "#c9c9c9")
        .attr("stroke-dasharray", "2,2");
});

const descriptionBoxWidth = 420;
const descriptionBoxHeight = 50;

const descriptionBox = svg.append("g")
    .attr("transform", `translate(${marginLeft}, ${height - marginBottom - descriptionBoxHeight})`);

descriptionBox.append("rect")
    .attr("width", descriptionBoxWidth)
    .attr("height", descriptionBoxHeight)
    .attr("fill", "#fff");

descriptionBox.append("text")
    .attr("x", 15)
    .attr("y", 20)
    .attr("class", "text-box")
    .attr("dy", "0.35em")
    .style("font-size", "18px") // Set the font size of the text
    .text("https://github.com/phlogisticfugu/phlogistic-llm-map");

// Paint links/nodes from current simulation positions.
function paintPositions() {
    link
        .attr("x1", d => d.source.x)
        .attr("y1", d => d.source.y)
        .attr("x2", d => d.target.x)
        .attr("y2", d => d.target.y);

    node
        .attr("transform", d => `translate(${d.x},${d.y})`);
}

// Clamp to content box first — de-overlap must run on the CLAMPED coordinates.
// (It used to run before this clamp, which snapped de-overlapped labels back
// onto shared boundary rows, re-creating the collisions at the canvas edges.)
function clampPositions() {
    node.each(d => {
        d.x = Math.max(marginLeft + d.data.radius, Math.min(width - marginRight - d.data.radius, d.x));
        d.y = Math.max(marginTop + textLabelOffset + d.data.radius, Math.min(height - marginBottom - d.data.radius, d.y));
    });
}

// Deterministic de-overlap pass: models released on the same day share an x
// column, so force equilibrium alone can leave label bounds crossing. Labels
// whose x-ranges overlap form "chains" (transitive via x-adjacency, found by
// a sorted sweep); inside each chain labels are restacked top-to-bottom so
// consecutive labels keep >=23px vertical separation (full 16px text band +
// margin). Repeat until stable; runs on clamped, painted coordinates.
const labelWidth = name => name.length * 16 * 0.62;
function resolveOverlaps(maxPasses) {
    const sep = 23;
    const yBot = d => height - marginBottom - d.data.radius;
    for (let pass = 0; pass < maxPasses; pass++) {
        const sorted = nodes.slice().sort((a, b) => a.x - b.x);
        let moved = 0;
        let chain = [];
        let chainRight = -Infinity;
        const flush = () => {
            if (chain.length > 1) {
                chain.sort((p, q) => p.y - q.y);
                for (let k = 1; k < chain.length; k++) {
                    const prev = chain[k - 1], cur = chain[k];
                    if (cur.y - prev.y < sep) {
                        const target = Math.min(yBot(cur), prev.y + sep);
                        if (target > cur.y + 0.5) { cur.y = target; moved++; }
                    }
                }
            }
            chain = [];
            chainRight = -Infinity;
        };
        for (const n of sorted) {
            const half = labelWidth(n.data.name) / 2;
            if (chain.length && n.x - half < chainRight) {
                chain.push(n);
                if (n.x + half > chainRight) chainRight = n.x + half;
            } else {
                flush();
                chain = [n];
                chainRight = n.x + half;
            }
        }
        flush();
        if (!moved) break;
    }
}

function updatePositions() {
    clampPositions();
    resolveOverlaps(4);
    paintPositions();
}

clampPositions();
resolveOverlaps(64);
paintPositions();

simulation.on("tick", updatePositions); // live repaint while dragging (re-clamps + re-resolves)

function dragHandler(simulation) {
    function dragstarted(event, d) {
        if (!event.active) simulation.alphaTarget(0.3).restart();
        d.fx = d.x;
        d.fy = d.y;
    }

    function dragged(event, d) {
        d.fx = event.x;
        d.fy = event.y;
    }

    function dragended(event, d) {
        if (!event.active) simulation.alphaTarget(0);
        d.fx = null;
        d.fy = null;
    }

    return d3.drag()
        .on("start", dragstarted)
        .on("drag", dragged)
        .on("end", dragended);
}

// Function to handle mouseover event
function handleMouseOver(event, d) {
  // Append a custom tooltip with rich content
  const tooltip = d3.select("body")
    .append("div")
    .attr("class", "tooltip")
    .style("position", "absolute")
    .style("pointer-events", "none")
    .style("left", event.pageX + 10 + "px") // Position the tooltip relative to the mouse
    .style("top", event.pageY + 10 + "px");

  // Add rich content to the tooltip
  let content_html = `
    <h3>${d.data.name}</h3>
    <p>${d.data.publish_date} - ${d.data.publisher}</p>
  `
  if (d.data.num_citations > 0) {
    content_html += `<p>Google Scholar Citations: ${d.data.num_citations}</p>`
  } else {
    content_html += "<p>No Preprint Paper</p>"
  }
  if (d.data.is_free_commercial_use === "Y") {
    content_html += "<p>Free for commercial use</p>"
  }
  tooltip.html(content_html);
}

// Function to handle mouseout event
function handleMouseOut() {
  // Remove the custom tooltip when the mouse moves out of the node
  d3.select(".tooltip").remove();
}

container
    .append(() => svg.node());

container
    .selectAll(".img-fallback").style("display", "none");
