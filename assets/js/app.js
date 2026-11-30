(() => {
  const FAV_KEY = 'mar_favs_v1';
  // Acima deste valor o produto sai da vitrine principal e vai pra seção
  // "Equipamentos Industriais". Motivo: o cookie de afiliado do Mercado Livre
  // dura 24h e compra industrial leva semanas — não converte nessa janela.
  const INDUSTRIAL_MIN = 15000;
  const state = {
    products: [],
    categorias: [],
    categoriasMap: {},   // slug -> {nome, grupo}
    activeCat: 'todas',
    activeGrupo: 'todos', // 'todos' | 'ferramentas' | 'maquinas'
    priceMin: null,
    priceMax: null,
    sources: new Set(['mercadolivre','shopee','aliexpress','outros']),
    search: '',
    onlyFavs: false,
    favs: new Set(),
  };

  try { state.favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]')); } catch(e){}

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  const fmtBR = n => (typeof n === 'number' && !Number.isNaN(n))
    ? n.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })
    : '—';

  // Faixa de preço: mostra como "R$ X a R$ Y" com ±12% arredondado por escala.
  // Pra ferramentas baratinhas (< R$ 50) mantém preço exato pra não ficar esquisito.
  function priceRange(n){
    if (typeof n !== 'number' || Number.isNaN(n)) return '—';
    if (n < 50) return fmtBR(n);
    const step = n < 200 ? 10 : n < 2000 ? 50 : n < 10000 ? 100 : 500;
    const round = (v, s, mode) => {
      const r = v / s;
      return (mode === 'down' ? Math.floor(r) : Math.ceil(r)) * s;
    };
    const lo = round(n * 0.88, step, 'down');
    const hi = round(n * 1.12, step, 'up');
    return `${fmtBR(lo)} a ${fmtBR(hi)}`;
  }

  const srcLabel = s => ({mercadolivre:'Mercado Livre', shopee:'Shopee', aliexpress:'AliExpress', outros:'Loja Oficial'}[s] || s);
  const srcClass = s => ({mercadolivre:'ml', shopee:'shopee', aliexpress:'aliexpress'}[s] || '');

  const isIndustrial = p => typeof p.preco === 'number' && p.preco >= INDUSTRIAL_MIN;

  // Dispara evento no Google Analytics quando alguém clica num produto.
  // Fica inerte enquanto o GA não estiver configurado no index.html.
  function trackClick(p, origem){
    if (typeof window.gtag !== 'function') return;
    window.gtag('event', 'select_item', {
      item_list_name: origem,
      items: [{
        item_id: p.id,
        item_name: p.nome,
        item_category: p.categoria,
        item_brand: p.fonte,
        price: p.preco,
        currency: 'BRL'
      }]
    });
  }

  async function loadData(){
    try{
      const res = await fetch('products.json?v=' + Date.now(), {cache:'no-store'});
      if(!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      state.categorias = data.categorias || [];
      state.categoriasMap = {};
      state.categorias.forEach(c => { state.categoriasMap[c.slug] = c; });
      state.products = (data.products || []).map(p => ({
        id: p.id,
        nome: p.nome || '',
        categoria: p.categoria || 'outros',
        grupo: (state.categoriasMap[p.categoria]?.grupo) || 'maquinas',
        preco: typeof p.preco === 'number' ? p.preco : null,
        preco_data: p.preco_data || '',
        imagem: p.imagem || '',
        link_afiliado: p.link_afiliado || '',
        nota: p.nota || '',
        fonte: (p.fonte || 'mercadolivre').toLowerCase(),
      }));
      // (data de atualização removida — não exibimos mais no site)
    }catch(err){
      console.error('[loadData]', err);
      $('#grid').innerHTML = '<p class="muted">Produtos ainda não foram cadastrados. Edite <code>products.json</code>.</p>';
    }
  }

  function renderCatStrip(){
    const strip = $('#catStrip');
    const list = $('#catFilterList');
    const all = [{slug:'todas', nome:'Todas'}, ...state.categorias];
    strip.innerHTML = all.map(c =>
      `<button class="cat-chip${c.slug===state.activeCat?' active':''}" type="button" data-cat="${c.slug}">${c.nome}</button>`
    ).join('');
    list.innerHTML = all.map(c =>
      `<li><label><input type="radio" name="catf" value="${c.slug}" ${c.slug===state.activeCat?'checked':''}> ${c.nome}</label></li>`
    ).join('');

    strip.querySelectorAll('.cat-chip').forEach(b => b.addEventListener('click', () => {
      state.activeCat = b.dataset.cat;
      state.activeGrupo = 'todos';
      syncCatUI();
      renderGrid();
      updateShopTitle();
      document.getElementById('ofertas')?.scrollIntoView({behavior:'smooth', block:'start'});
    }));
    list.querySelectorAll('input[name=catf]').forEach(r => r.addEventListener('change', () => {
      state.activeCat = r.value;
      syncCatUI();
      renderGrid();
      updateShopTitle();
    }));
  }

  function syncCatUI(){
    $$('.cat-chip').forEach(b => b.classList.toggle('active', b.dataset.cat === state.activeCat));
    $$('input[name=catf]').forEach(r => { r.checked = r.value === state.activeCat; });
    $$('input[name=grupof]').forEach(r => { r.checked = r.value === state.activeGrupo; });
  }

  function updateShopTitle(){
    const el = $('#shopTitle');
    if (!el) return;
    if (state.activeCat !== 'todas') {
      const cat = state.categoriasMap[state.activeCat];
      el.textContent = cat ? cat.nome : 'Produtos';
    } else if (state.activeGrupo === 'ferramentas') {
      el.textContent = '🔧 Ferramentas';
    } else if (state.activeGrupo === 'maquinas') {
      el.textContent = '⚙️ Máquinas';
    } else {
      el.textContent = 'Todos os Produtos';
    }
  }

  function filtered(){
    const q = state.search.trim().toLowerCase();
    return state.products.filter(p => {
      // Industriais têm seção própria; só aparecem na vitrine via busca direta
      if (isIndustrial(p) && !q) return false;
      if (state.activeGrupo !== 'todos' && p.grupo !== state.activeGrupo) return false;
      if (state.activeCat !== 'todas' && p.categoria !== state.activeCat) return false;
      if (!state.sources.has(p.fonte)) return false;
      if (state.priceMin != null && (p.preco == null || p.preco < state.priceMin)) return false;
      if (state.priceMax != null && (p.preco == null || p.preco > state.priceMax)) return false;
      if (state.onlyFavs && !state.favs.has(p.id)) return false;
      if (q && !p.nome.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function buildCard(p, origem = 'vitrine'){
    const tpl = $('#cardTpl');
    const node = tpl.content.firstElementChild.cloneNode(true);
    node.dataset.id = p.id;
    const img = node.querySelector('.card-img img');
    const imgA = node.querySelector('.card-img');
    const title = node.querySelector('.card-title a');
    const buy = node.querySelector('.btn-buy');
    const price = node.querySelector('.price');
    const badge = node.querySelector('.src-badge');
    const fav = node.querySelector('.fav');

    img.src = p.imagem || 'assets/img/placeholder.svg';
    img.alt = p.nome;
    imgA.href = p.link_afiliado || '#';
    title.textContent = p.nome;
    title.href = p.link_afiliado || '#';
    buy.href = p.link_afiliado || '#';
    buy.textContent = 'Ver Oferta →';
    price.textContent = priceRange(p.preco);
    const note = node.querySelector('.card-note');
    if (note && p.nota) { note.textContent = p.nota; note.hidden = false; }
    badge.textContent = srcLabel(p.fonte);
    badge.className = 'src-badge ' + srcClass(p.fonte);

    if (state.favs.has(p.id)) fav.classList.add('on');
    fav.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      toggleFav(p.id, fav);
    });

    // Qualquer caminho até o anúncio conta como clique no produto
    [buy, title, imgA].forEach(el => {
      el.addEventListener('click', () => trackClick(p, origem));
    });

    return node;
  }

  function renderGrid(){
    const grid = $('#grid');
    const items = filtered();
    $('#resultCount').textContent = items.length ? `${items.length} produto${items.length>1?'s':''}` : '';
    grid.innerHTML = '';
    if (!items.length) {
      grid.innerHTML = '<p class="muted">Nenhum produto encontrado com esses filtros.</p>';
      return;
    }
    const frag = document.createDocumentFragment();
    items.forEach(p => frag.appendChild(buildCard(p)));
    grid.appendChild(frag);
  }

  function renderCarousel(elId, items, limit){
    const grid = document.getElementById(elId);
    if (!grid) return;
    const list = items.slice(0, limit);
    grid.innerHTML = '';
    // Duplica os itens pra criar efeito de loop infinito
    list.forEach(p => grid.appendChild(buildCard(p, elId)));
    list.forEach(p => grid.appendChild(buildCard(p, elId)));
    // Oculta "Ver todas" se não houver mais produtos além do limite
    const section = grid.closest('.section-block');
    const seeAll = section?.querySelector('.see-all');
    if (seeAll) {
      const grupo = seeAll.dataset.grupo;
      const total = state.products.filter(p => p.grupo === grupo).length;
      seeAll.style.display = total > list.length ? '' : 'none';
    }
    // Setas (só se houver overflow)
    const wrap = grid.closest('.carousel-wrap');
    if (wrap) {
      requestAnimationFrame(() => {
        const overflow = grid.scrollWidth > grid.clientWidth + 10;
        wrap.querySelectorAll('.carousel-btn').forEach(b => b.style.display = overflow ? '' : 'none');
      });
    }
    // Auto-scroll infinito
    startAutoScroll(grid);
  }

  const autoScrollers = new WeakMap();
  function startAutoScroll(grid){
    if (autoScrollers.has(grid)) clearInterval(autoScrollers.get(grid).id);
    const state = { paused: false, id: 0, wheelTimer: 0 };
    grid.addEventListener('mouseenter', () => { state.paused = true; });
    grid.addEventListener('mouseleave', () => { state.paused = false; });
    grid.addEventListener('touchstart', () => { state.paused = true; }, {passive:true});
    grid.addEventListener('touchend', () => { setTimeout(() => { state.paused = false; }, 3500); }, {passive:true});
    grid.addEventListener('wheel', () => {
      state.paused = true;
      clearTimeout(state.wheelTimer);
      state.wheelTimer = setTimeout(() => { state.paused = false; }, 3000);
    }, {passive:true});

    // ~25 px/s = 0.5px a cada 20ms
    state.id = setInterval(() => {
      if (state.paused) return;
      const half = grid.scrollWidth / 2;
      if (grid.scrollLeft >= half) {
        grid.scrollLeft = grid.scrollLeft - half;
      }
      grid.scrollLeft = grid.scrollLeft + 0.5;
    }, 20);
    autoScrollers.set(grid, state);
  }

  function renderFerramentasSection(){
    const items = state.products.filter(p => p.grupo === 'ferramentas' && !isIndustrial(p));
    renderCarousel('gridFerramentas', items, 6);
  }

  function renderMaisVendidosSection(){
    // Só máquinas que fecham dentro da janela de 24h do cookie de afiliado,
    // da mais barata pra mais cara (compra por impulso converte melhor)
    const items = state.products
      .filter(p => p.grupo === 'maquinas' && !isIndustrial(p))
      .sort((a, b) => (a.preco ?? 0) - (b.preco ?? 0));
    renderCarousel('gridMaisVendidos', items, 6);
  }

  function renderIndustriaisSection(){
    const grid = document.getElementById('gridIndustriais');
    if (!grid) return;
    const items = state.products
      .filter(isIndustrial)
      .sort((a, b) => (a.preco ?? 0) - (b.preco ?? 0));
    grid.innerHTML = '';
    if (!items.length){
      document.getElementById('industriais')?.setAttribute('hidden', '');
      return;
    }
    items.forEach(p => grid.appendChild(buildCard(p, 'industriais')));
  }

  function toggleFav(id, el){
    if (state.favs.has(id)) { state.favs.delete(id); el.classList.remove('on'); }
    else { state.favs.add(id); el.classList.add('on'); }
    try { localStorage.setItem(FAV_KEY, JSON.stringify([...state.favs])); } catch(e){}
    if (state.onlyFavs) renderGrid();
  }

  function wireUI(){
    // Busca - funciona com cada tecla digitada
    const qInput = $('#q');
    qInput.addEventListener('input', e => {
      state.search = e.target.value || '';
      renderGrid();
      // Scroll ao grid se ainda não visível
      if (state.search.length > 0) {
        const g = document.getElementById('ofertas');
        if (g && window.scrollY < g.offsetTop - 200) {
          g.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    });

    // Preço
    $('#priceMin').addEventListener('input', e => {
      const v = parseFloat(e.target.value);
      state.priceMin = isNaN(v) ? null : v;
      renderGrid();
    });
    $('#priceMax').addEventListener('input', e => {
      const v = parseFloat(e.target.value);
      state.priceMax = isNaN(v) ? null : v;
      renderGrid();
    });

    // Fontes
    $$('.src-chk').forEach(c => c.addEventListener('change', () => {
      state.sources = new Set($$('.src-chk').filter(x => x.checked).map(x => x.value));
      renderGrid();
    }));

    // Favoritos
    $('#onlyFavs').addEventListener('change', e => {
      state.onlyFavs = e.target.checked;
      renderGrid();
    });

    // Grupo (Ferramentas / Máquinas / Todos)
    $$('input[name=grupof]').forEach(r => r.addEventListener('change', () => {
      state.activeGrupo = r.value;
      state.activeCat = 'todas';
      syncCatUI();
      renderGrid();
      updateShopTitle();
    }));

    // Limpar filtros
    $('#clearFilters').addEventListener('click', () => {
      state.activeCat = 'todas';
      state.activeGrupo = 'todos';
      state.priceMin = state.priceMax = null;
      state.sources = new Set(['mercadolivre','shopee','aliexpress','outros']);
      state.onlyFavs = false;
      state.search = '';
      qInput.value = '';
      $('#priceMin').value = '';
      $('#priceMax').value = '';
      $$('.src-chk').forEach(c => c.checked = true);
      $('#onlyFavs').checked = false;
      syncCatUI();
      renderGrid();
      updateShopTitle();
    });

    // Mobile filters
    $('#openFilters').addEventListener('click', () => $('#filters').classList.add('open'));
    $('#closeFilters').addEventListener('click', () => $('#filters').classList.remove('open'));

    // Header inteiro se oculta ao rolar pra baixo (mesma técnica do ML mobile).
    // Esconder só a strip causava loop: altura do header mudava → scrollY
    // mudava → detectava como "scroll up" → mostrava de novo → loop infinito.
    // Escondendo o header inteiro, a altura total não muda (ele usa transform).
    const header = document.querySelector('.site-header');
    let lastDirY = window.scrollY;
    let isHidden = false;
    let scheduled = false;
    const isMobile = window.matchMedia('(max-width: 960px)').matches;
    const DELTA = isMobile ? 30 : 15;
    const SHOW_THRESHOLD = 100;

    const processScroll = () => {
      scheduled = false;
      const y = window.scrollY;
      if (y < 0) return;
      if (y < SHOW_THRESHOLD) {
        if (isHidden) { header?.classList.remove('hidden-header'); isHidden = false; }
        lastDirY = y;
        return;
      }
      const delta = y - lastDirY;
      if (Math.abs(delta) < DELTA) return;
      if (delta > 0 && !isHidden) {
        header?.classList.add('hidden-header');
        isHidden = true;
        lastDirY = y;
      } else if (delta < 0 && isHidden) {
        header?.classList.remove('hidden-header');
        isHidden = false;
        lastDirY = y;
      }
    };

    window.addEventListener('scroll', () => {
      if (scheduled) return;
      scheduled = true;
      setTimeout(processScroll, 80);
    }, {passive:true});

    // Big-cats + Ver todas: filtra grupo e scroll pro grid principal
    const goToGrupo = grupo => {
      state.activeGrupo = grupo;
      state.activeCat = 'todas';
      state.search = '';
      qInput.value = '';
      syncCatUI();
      renderGrid();
      updateShopTitle();
      location.hash = 'grupo=' + grupo;
      document.getElementById('ofertas')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    $$('.big-cat').forEach(el => {
      el.addEventListener('click', e => {
        const grupo = el.dataset.grupo;
        if (!grupo) return;
        e.preventDefault();
        goToGrupo(grupo);
      });
    });
    $$('.see-all').forEach(el => {
      el.addEventListener('click', e => {
        const grupo = el.dataset.grupo;
        if (!grupo) return;
        e.preventDefault();
        goToGrupo(grupo);
      });
    });

    // "Por onde começar": cada faixa aplica o filtro de preço e leva pro grid
    $$('.start-tier').forEach(el => {
      el.addEventListener('click', () => {
        const min = el.dataset.min ? parseFloat(el.dataset.min) : null;
        const max = el.dataset.max ? parseFloat(el.dataset.max) : null;
        state.priceMin = min;
        state.priceMax = max;
        state.activeGrupo = 'todos';
        state.activeCat = 'todas';
        state.search = '';
        qInput.value = '';
        $('#priceMin').value = min ?? '';
        $('#priceMax').value = max ?? '';
        syncCatUI();
        renderGrid();
        const t = $('#shopTitle');
        if (t) {
          const label = el.querySelector('.tier-price')?.textContent?.trim();
          t.textContent = label ? `Produtos de ${label}` : 'Produtos';
        }
        document.getElementById('ofertas')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    // Setas carrossel
    $$('.carousel-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.dataset.target);
        if (!target) return;
        const step = Math.min(target.clientWidth * 0.8, 500);
        target.scrollBy({ left: btn.classList.contains('carousel-next') ? step : -step, behavior: 'smooth' });
      });
    });

    // Back to top
    const backTop = $('#backTop');
    window.addEventListener('scroll', () => {
      backTop.hidden = window.scrollY < 600;
    });
    backTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    // Deep link via hash
    const applyHash = () => {
      const grupo = /grupo=([^&]+)/.exec(location.hash);
      const cat = /categoria=([^&]+)/.exec(location.hash);
      if (grupo) {
        state.activeGrupo = decodeURIComponent(grupo[1]);
        state.activeCat = 'todas';
      } else if (cat) {
        const slug = decodeURIComponent(cat[1]);
        if (state.categoriasMap[slug]) {
          state.activeCat = slug;
          state.activeGrupo = 'todos';
        }
      }
      syncCatUI();
      renderGrid();
      updateShopTitle();
    };
    window.addEventListener('hashchange', applyHash);
    if (location.hash) applyHash();

    $('#yr').textContent = new Date().getFullYear();
  }

  (async function init(){
    await loadData();
    renderCatStrip();
    wireUI();
    renderFerramentasSection();
    renderMaisVendidosSection();
    renderIndustriaisSection();
    renderGrid();
    updateShopTitle();
  })();
})();
