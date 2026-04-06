// script.js
const firebaseConfig = {
  apiKey: "AIzaSyB2w-M3ztWkXun8NQIIHhoT7sohoyeLDPk",
  authDomain: "bonev-dom-6ebf4.firebaseapp.com",
  projectId: "bonev-dom-6ebf4",
  storageBucket: "bonev-dom-6ebf4.firebasestorage.app",
  messagingSenderId: "480549999204",
  appId: "1:480549999204:web:8c137c0e997e0f0ce58571"
};

if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);

const auth = firebase.auth();
const db = firebase.firestore();

const ADMIN_EMAIL = "bonevtim@gmail.com";

let currentUser = null;
let currentHouseId = null;
let housesCache = [];

let likedSet = new Set();
let favSet = new Set();

let mailBadgeUnsub = null;
let chatUnsub = null;
let currentConvId = null;

/* ---------- helpers ---------- */
const qs = (id) => document.getElementById(id);
const show = (el) => el && el.classList.remove("hidden");
const hide = (el) => el && el.classList.add("hidden");

function escapeHTML(str){
  return String(str ?? "").replace(/[&<>"']/g, (m) => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"
  }[m]));
}
function getHouseImages(h){
  if (Array.isArray(h.imageUrls) && h.imageUrls.length) return h.imageUrls;
  if (h.imageUrl) return [h.imageUrl];
  return [];
}
function placeholderImg(){
  return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='500'%3E%3Crect width='100%25' height='100%25' fill='%23f2f4f8'/%3E%3Ctext x='50%25' y='50%25' fill='%235b6475' font-family='Arial' font-size='30' text-anchor='middle' dominant-baseline='middle'%3ENo image%3C/text%3E%3C/svg%3E";
}
function setActiveSection(sectionId){
  const sections = ["homeSection","listSection","detailSection","favoritesSection","mailSection","profileSection","aboutSection"];
  sections.forEach(id => {
    const el = qs(id);
    if (!el) return;
    if (id === sectionId) show(el);
    else hide(el);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ✅ CHAT SCROLL: фиксира височина + flex, за да скролва винаги */
function ensureChatScrollable(){
  const modal = qs("chatModal");
  const box = qs("chatMessages");
  const chatBox = document.querySelector(".chat-box");

  if (modal){
    modal.style.overflow = "hidden";
  }

  if (chatBox){
    chatBox.style.display = "flex";
    chatBox.style.flexDirection = "column";
    chatBox.style.height = "80vh";
    chatBox.style.maxHeight = "80vh";
    chatBox.style.minHeight = "420px";
  }

  if (box){
    box.style.flex = "1";
    box.style.minHeight = "0"; // ✅ много важно за flex scroll
    box.style.overflowY = "auto";
    box.style.webkitOverflowScrolling = "touch";
    box.style.paddingBottom = "10px";
    box.style.maxHeight = "100%";
  }
}

function isNearBottom(el, threshold = 40){
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
}
function scrollChatToBottom(el){
  if (!el) return;
  el.scrollTop = el.scrollHeight;
}

/* ---------- AUTH MODAL ---------- */
function openLoginModal(){
  qs("authMsg").textContent = "";
  show(qs("loginModal"));
}
function closeLoginModal(){
  hide(qs("loginModal"));
}

async function loadUserSets(){
  likedSet = new Set();
  favSet = new Set();
  if (!currentUser) return;

  const [likesSnap, favSnap] = await Promise.all([
    db.collection("users").doc(currentUser.uid).collection("likes").get(),
    db.collection("users").doc(currentUser.uid).collection("favorites").get()
  ]);
  likesSnap.forEach(d => likedSet.add(d.id));
  favSnap.forEach(d => favSet.add(d.id));
}

async function login(){
  const email = qs("emailInput").value.trim();
  const pass = qs("passwordInput").value;
  qs("authMsg").textContent = "";
  try{
    await auth.signInWithEmailAndPassword(email, pass);
    qs("authMsg").textContent = "✅ Успешен вход.";
    setTimeout(closeLoginModal, 300);
  }catch(e){
    qs("authMsg").textContent = e.message || "Грешка при вход.";
  }
}

async function register(){
  const name = qs("nameInput").value.trim();
  const email = qs("emailInput").value.trim();
  const pass = qs("passwordInput").value;
  qs("authMsg").textContent = "";
  try{
    const cred = await auth.createUserWithEmailAndPassword(email, pass);
    if (name) await cred.user.updateProfile({ displayName: name });

    await db.collection("users").doc(cred.user.uid).set({
      uid: cred.user.uid,
      email: cred.user.email || "",
      name: name || "Потребител",
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge:true });

    qs("authMsg").textContent = "✅ Регистрацията е успешна.";
    setTimeout(closeLoginModal, 300);
  }catch(e){
    qs("authMsg").textContent = e.message || "Грешка при регистрация.";
  }
}

/* ---------- MAIL BADGE (само клиенти, НЕ админ) ---------- */
function stopMailBadge(){
  if (mailBadgeUnsub) mailBadgeUnsub();
  mailBadgeUnsub = null;
  const b = qs("mailBadge");
  if (b){ b.textContent = "0"; b.classList.add("hidden"); }
}

function startMailBadge(){
  stopMailBadge();
  if (!currentUser) return;
  if (currentUser.email === ADMIN_EMAIL) return;

  const badge = qs("mailBadge");
  if (!badge) return;

  mailBadgeUnsub = db.collection("conversations")
    .where("userUid","==", currentUser.uid)
    .onSnapshot((snap)=>{
      let total = 0;
      snap.forEach(d => { total += Number(d.data().unreadForUser || 0); });
      badge.textContent = String(total);
      if (total > 0) badge.classList.remove("hidden");
      else badge.classList.add("hidden");
    });
}

/* ---------- CLIENT MAIL THREADS (без orderBy -> без index) ---------- */
async function loadMailThreads(){
  const list = qs("mailThreads");
  const empty = qs("mailEmpty");
  if (!list || !empty) return;

  list.innerHTML = "";
  hide(empty);

  if (!currentUser){
    show(empty);
    empty.textContent = "Трябва да влезеш, за да виждаш поща.";
    return;
  }

  if (currentUser.email === ADMIN_EMAIL){
    show(empty);
    empty.textContent = "Админ пощата е само в admin.html.";
    return;
  }

  const snap = await db.collection("conversations")
    .where("userUid","==", currentUser.uid)
    .get();

  if (snap.empty){
    show(empty);
    empty.textContent = "Нямаш разговори още.";
    return;
  }

  const threads = snap.docs.map(d => ({ id:d.id, ...d.data() }))
    .sort((a,b)=>{
      const ta = a.lastAt?.toMillis ? a.lastAt.toMillis() : 0;
      const tb = b.lastAt?.toMillis ? b.lastAt.toMillis() : 0;
      return tb - ta;
    });

  threads.forEach(c=>{
    const unread = Number(c.unreadForUser || 0);
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:flex-start;">
        <div>
          <div class="cardTitle">${escapeHTML(c.houseTitle || "Обява")}</div>
          <div class="muted" style="font-size:12px;margin-top:6px;">Последно: ${escapeHTML(c.lastMessage || "")}</div>
        </div>
        ${unread>0 ? `<span class="badge-dot" style="background:#e11d48;color:#fff;border-radius:999px;padding:4px 8px;font-weight:900;font-size:12px;">${unread}</span>` : ``}
      </div>
      <div class="cardActions" style="margin-top:10px;">
        <button class="btn btn-primary openBtn">Отвори</button>
      </div>
    `;
    card.querySelector(".openBtn").onclick = async () => openChatFromConv(c.id);
    list.appendChild(card);
  });
}

/* ---------- CHAT (скрол работи и за админ, и за клиент) ---------- */
function stopChatListener(){
  if (chatUnsub) chatUnsub();
  chatUnsub = null;
}

async function openChatFromConv(convId){
  currentConvId = convId;
  show(qs("chatModal"));

  const box = qs("chatMessages");
  if (box) box.innerHTML = "";
  if (qs("chatText")) qs("chatText").value = "";

  ensureChatScrollable();

  // mark read за клиента
  if (currentUser && currentUser.email !== ADMIN_EMAIL){
    await db.collection("conversations").doc(convId).set({ unreadForUser: 0 }, { merge:true });
  }

  startChatListener();
}

function startChatListener(){
  stopChatListener();
  if (!currentConvId) return;

  ensureChatScrollable();
  const box = qs("chatMessages");
  scrollChatToBottom(box);

  chatUnsub = db.collection("conversations")
    .doc(currentConvId)
    .collection("messages")
    .orderBy("createdAt","asc")
    .onSnapshot((snap)=>{
      const box = qs("chatMessages");
      ensureChatScrollable();

      const keepBottom = isNearBottom(box);

      if (box) box.innerHTML = "";
      snap.forEach(d=>{
        const m = d.data();
        const mine = (m.senderUid && currentUser && m.senderUid === currentUser.uid);
        const div = document.createElement("div");
        div.className = `bubble ${mine ? "me":"them"}`;
        div.innerHTML = `
          <div>${escapeHTML(m.text || "")}</div>
          <div class="bubble-meta">${escapeHTML(m.senderName || "")}</div>
        `;
        box && box.appendChild(div);
      });

      if (keepBottom) scrollChatToBottom(box);
    });
}

async function sendChatMessage(){
  if (!currentUser){
    alert("Трябва да влезеш.");
    return;
  }
  if (!currentConvId){
    alert("Няма избран разговор.");
    return;
  }

  const text = qs("chatText").value.trim();
  if (!text) return;
  qs("chatText").value = "";

  await db.collection("conversations")
    .doc(currentConvId)
    .collection("messages")
    .add({
      text,
      senderUid: currentUser.uid,
      senderEmail: currentUser.email || "",
      senderName: currentUser.displayName || "Потребител",
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

  // user -> admin unread
  if (currentUser.email !== ADMIN_EMAIL){
    await db.collection("conversations").doc(currentConvId).set({
      lastMessage: text,
      lastAt: firebase.firestore.FieldValue.serverTimestamp(),
      unreadForAdmin: firebase.firestore.FieldValue.increment(1),
      unreadForUser: 0
    }, { merge:true });
  }

  const box = qs("chatMessages");
  if (isNearBottom(box)) scrollChatToBottom(box);
}

/* ---------- LIKE (1 click, count) ---------- */
async function toggleLike(houseId){
  if (!currentUser) return openLoginModal();

  const likeRef = db.collection("users").doc(currentUser.uid).collection("likes").doc(houseId);
  const houseRef = db.collection("houses").doc(houseId);

  let newCount = null;
  let nowLiked = null;

  await db.runTransaction(async (tx) => {
    const likeSnap = await tx.get(likeRef);
    const houseSnap = await tx.get(houseRef);
    const currentCount = (houseSnap.exists && houseSnap.data().likeCount) ? Number(houseSnap.data().likeCount) : 0;

    if (likeSnap.exists){
      tx.delete(likeRef);
      newCount = Math.max(0, currentCount - 1);
      nowLiked = false;
      tx.set(houseRef, { likeCount: newCount }, { merge:true });
    } else {
      tx.set(likeRef, { createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      newCount = currentCount + 1;
      nowLiked = true;
      tx.set(houseRef, { likeCount: newCount }, { merge:true });
    }
  });

  if (nowLiked) likedSet.add(houseId);
  else likedSet.delete(houseId);

  const cache = housesCache.find(x=>x.id===houseId);
  if (cache) cache.likeCount = newCount ?? Number(cache.likeCount||0);

  if (currentHouseId === houseId){
    const c = qs("detailLikeCount");
    if (c) c.textContent = String(newCount ?? "");
    refreshDetailButtons(houseId);
  }

  renderHouses(housesCache);
}

/* ---------- FAVORITES ---------- */
async function toggleFavorite(houseId){
  if (!currentUser) return openLoginModal();

  const favRef = db.collection("users").doc(currentUser.uid).collection("favorites").doc(houseId);
  const snap = await favRef.get();

  if (snap.exists){
    await favRef.delete();
    favSet.delete(houseId);
  } else {
    await favRef.set({ createdAt: firebase.firestore.FieldValue.serverTimestamp() });
    favSet.add(houseId);
  }

  refreshDetailButtons(houseId);

  if (!qs("favoritesSection").classList.contains("hidden")){
    await loadFavorites();
  }
  renderHouses(housesCache);
}

async function loadFavorites(){
  const grid = qs("favoritesGrid");
  const empty = qs("favoritesEmpty");
  if (!grid || !empty) return;

  grid.innerHTML = "";

  if (!currentUser){
    show(empty);
    empty.textContent = "Трябва да влезеш, за да виждаш любими.";
    return;
  }

  const favSnap = await db.collection("users").doc(currentUser.uid).collection("favorites").get();
  const ids = favSnap.docs.map(d => d.id);
  favSet = new Set(ids);

  if (!ids.length){
    show(empty);
    empty.textContent = "Нямаш любими още.";
    return;
  }
  hide(empty);

  const docs = await Promise.all(ids.map(id => db.collection("houses").doc(id).get()));
  const list = docs.filter(d => d.exists).map(d => ({ id:d.id, ...d.data() }));

  list.forEach(h=>{
    const imgs = getHouseImages(h);
    const cover = imgs[0] || placeholderImg();

    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <img class="cardImg" src="${escapeHTML(cover)}" alt="House" />
      <div class="cardTitle">${escapeHTML(h.title || "")}</div>
      <div class="cardPrice">${escapeHTML(h.price || "")}</div>
      <div class="cardActions">
        <button class="btn btn-primary viewBtn">Виж повече</button>
        <button class="btn btn-soft delBtn" style="border-color:#ffd0d0;color:#b02121;">Премахни</button>
      </div>
    `;
    card.querySelector(".viewBtn").onclick = ()=>openDetail(h.id);
    card.querySelector(".delBtn").onclick = async ()=>{
      await db.collection("users").doc(currentUser.uid).collection("favorites").doc(h.id).delete();
      favSet.delete(h.id);
      await loadFavorites();
      if (currentHouseId === h.id) refreshDetailButtons(h.id);
      renderHouses(housesCache);
    };
    grid.appendChild(card);
  });
}

/* ---------- HOUSES ---------- */
async function loadHouses(){
  const snap = await db.collection("houses").get();
  housesCache = snap.docs.map(d => ({ id:d.id, ...d.data() }));
  renderHouses(housesCache);
}

function renderHouses(list){
  const grid = qs("housesGrid");
  const empty = qs("emptyState");
  const info = qs("resultsInfo");

  if (!grid || !empty) return;

  grid.innerHTML = "";
  if (info) info.textContent = list.length ? `Намерени: ${list.length}` : "";

  if (!list.length){
    show(empty);
    return;
  }
  hide(empty);

  list.forEach(h=>{
    const imgs = getHouseImages(h);
    const cover = imgs[0] || placeholderImg();
    const likeCount = Number(h.likeCount || 0);

    const isLiked = currentUser ? likedSet.has(h.id) : false;
    const isFav = currentUser ? favSet.has(h.id) : false;

    const card = document.createElement("div");
    card.className = "card";

    card.innerHTML = `
      <div class="cardBadges">
        <div class="badge like ${isLiked ? "on":""}" data-like title="Лайк (1 клик)">
          <span class="icon">👍</span>
          <span class="count">${likeCount}</span>
        </div>
        <div class="badge fav ${isFav ? "on":""}" data-fav title="Любими (1 клик)">
          <span class="icon">❤</span>
        </div>
      </div>

      <img class="cardImg" src="${escapeHTML(cover)}" alt="House" />
      <div class="cardTitle">${escapeHTML(h.title || "(без заглавие)")}</div>
      <div class="cardPrice">${escapeHTML(h.price || "")}</div>
      <div class="cardActions">
        <button class="btn btn-primary viewBtn">Виж повече</button>
      </div>
    `;

    card.querySelector(".viewBtn").onclick = ()=>openDetail(h.id);

    card.querySelector("[data-like]").onclick = async (e)=>{
      e.stopPropagation();
      if (!currentUser) return openLoginModal();
      await toggleLike(h.id);
    };

    card.querySelector("[data-fav]").onclick = async (e)=>{
      e.stopPropagation();
      if (!currentUser) return openLoginModal();
      await toggleFavorite(h.id);
    };

    grid.appendChild(card);
  });
}

async function openDetail(id){
  currentHouseId = id;
  setActiveSection("detailSection");

  const doc = await db.collection("houses").doc(id).get();
  if (!doc.exists){
    qs("detailContent").innerHTML = `<div class="card">Обявата не съществува.</div>`;
    return;
  }

  const h = doc.data();
  const imgs = getHouseImages(h);
  const main = imgs[0] || placeholderImg();
  const thumbs = imgs.map((src, idx)=>`<img class="galleryThumb ${idx===0?'active':''}" data-idx="${idx}" src="${escapeHTML(src)}"/>`).join("");

  qs("detailContent").innerHTML = `
    <div class="detail-wrap">
      <div class="card">
        <img id="galleryMain" class="galleryMain" src="${escapeHTML(main)}"/>
        <div id="galleryRow" class="galleryRow">${thumbs}</div>
      </div>
      <div class="card">
        <h2 style="margin:0 0 10px;">${escapeHTML(h.title || "")}</h2>
        <div style="font-weight:1000;font-size:22px;margin-bottom:10px;">${escapeHTML(h.price || "")}</div>
        <div class="muted" style="white-space:pre-wrap;">${escapeHTML(h.description || "")}</div>
        <div class="muted" style="margin-top:12px;font-size:12px;">👍 Лайкове: <b id="detailLikeCount">${Number(h.likeCount||0)}</b></div>
      </div>
    </div>
  `;

  const row = qs("galleryRow");
  row?.querySelectorAll(".galleryThumb").forEach(img=>{
    img.onclick = ()=>{
      const idx = Number(img.dataset.idx);
      qs("galleryMain").src = imgs[idx] || placeholderImg();
      row.querySelectorAll(".galleryThumb").forEach(t=>t.classList.remove("active"));
      img.classList.add("active");
    };
  });

  refreshDetailButtons(id);
}

function refreshDetailButtons(id){
  if (!currentUser) return;

  const likeBtn = qs("likeBtn");
  const favBtn = qs("favBtn");

  const liked = likedSet.has(id);
  const favOn = favSet.has(id);

  if (likeBtn) likeBtn.textContent = liked ? "👍 Харесано" : "👍 Харесай";

  if (favBtn){
    if (favOn){
      favBtn.textContent = "❤️ В любими";
      favBtn.classList.add("btn-fav-on");
    } else {
      favBtn.textContent = "❤️ Любими";
      favBtn.classList.remove("btn-fav-on");
    }
  }
}

/* ---------- EVENTS ---------- */
document.addEventListener("DOMContentLoaded", () => {
  qs("homeBtn").onclick = () => setActiveSection("homeSection");
  qs("listingsBtn").onclick = async () => { setActiveSection("listSection"); await loadHouses(); };
  qs("favoritesBtn").onclick = async () => { setActiveSection("favoritesSection"); await loadFavorites(); };
  qs("aboutBtn").onclick = () => setActiveSection("aboutSection");
  qs("profileBtn").onclick = () => setActiveSection("profileSection");

  qs("mailBtn").onclick = async () => {
    if (!currentUser) return openLoginModal();
    if (currentUser.email === ADMIN_EMAIL){
      alert("Админ пощата е само в admin.html.");
      return;
    }
    setActiveSection("mailSection");
    await loadMailThreads();
  };
  qs("refreshMailBtn").onclick = loadMailThreads;

  qs("seeMoreBtn").onclick = async () => { setActiveSection("listSection"); await loadHouses(); };
  qs("loginBigBtn").onclick = openLoginModal;

  qs("searchBtn").onclick = () => {
    const q = qs("searchInput").value.trim().toLowerCase();
    setActiveSection("listSection");
    if (!q) return renderHouses(housesCache);

    const filtered = housesCache.filter(h=>{
      const t=(h.title||"").toLowerCase();
      const p=(h.price||"").toLowerCase();
      const d=(h.description||"").toLowerCase();
      return t.includes(q)||p.includes(q)||d.includes(q);
    });
    renderHouses(filtered);
  };

  qs("loginOpenBtn").onclick = openLoginModal;
  qs("closeLoginModal").onclick = closeLoginModal;
  qs("loginBtn").onclick = login;
  qs("registerBtn").onclick = register;
  qs("logoutBtn").onclick = ()=>auth.signOut();

  qs("backBtn").onclick = ()=>setActiveSection("listSection");

  qs("likeBtn").onclick = async ()=>{
    if (!currentHouseId) return;
    if (!currentUser) return openLoginModal();
    await toggleLike(currentHouseId);
    refreshDetailButtons(currentHouseId);
  };

  qs("favBtn").onclick = async ()=>{
    if (!currentHouseId) return;
    if (!currentUser) return openLoginModal();
    await toggleFavorite(currentHouseId);
  };

  qs("messageBtn").onclick = async ()=>{
    if (!currentUser) return openLoginModal();
    if (!currentHouseId) return;

    const houseSnap = await db.collection("houses").doc(currentHouseId).get();
    const houseTitle = houseSnap.exists ? (houseSnap.data().title || "Обява") : "Обява";

    const convId = `${currentHouseId}__${currentUser.uid}`;
    await db.collection("conversations").doc(convId).set({
      houseId: currentHouseId,
      houseTitle,
      userUid: currentUser.uid,
      userEmail: currentUser.email || "",
      userName: currentUser.displayName || "Потребител",
      lastMessage: "",
      lastAt: firebase.firestore.FieldValue.serverTimestamp(),
      unreadForAdmin: firebase.firestore.FieldValue.increment(0),
      unreadForUser: firebase.firestore.FieldValue.increment(0)
    }, { merge:true });

    await openChatFromConv(convId);
  };

  qs("shareBtn").onclick = async ()=>{
    const url = window.location.href;
    try{
      if (navigator.share) await navigator.share({ title:"Bonev Dom", url });
      else await navigator.clipboard.writeText(url);
      alert("✅ Споделено/копирано!");
    }catch{}
  };

  qs("copyBtn").onclick = async ()=>{
    await navigator.clipboard.writeText(window.location.href);
    alert("✅ Копирано!");
  };

  qs("closeChatModal").onclick = ()=>{
    hide(qs("chatModal"));
    stopChatListener();
    currentConvId = null;
  };
  qs("sendChatBtn").onclick = sendChatMessage;
  qs("chatText").addEventListener("keydown",(e)=>{
    if(e.key==="Enter"){ e.preventDefault(); sendChatMessage(); }
  });

  setActiveSection("homeSection");
  loadHouses().catch(()=>{});
});

/* ---------- AUTH STATE (скрива пощата за админа в text.html) ---------- */
auth.onAuthStateChanged(async (user) => {
  currentUser = user || null;
  await loadUserSets();

  if (currentUser){
    hide(qs("loginOpenBtn"));
    show(qs("logoutBtn"));
  } else {
    show(qs("loginOpenBtn"));
    hide(qs("logoutBtn"));
  }

  qs("profileEmail").textContent = currentUser?.email || "-";
  qs("profileUid").textContent = currentUser?.uid || "-";
  qs("profileName").textContent = currentUser?.displayName || "-";

  if (currentUser && currentUser.email === ADMIN_EMAIL) show(qs("adminLink"));
  else hide(qs("adminLink"));

  if (currentUser && currentUser.email === ADMIN_EMAIL){
    hide(qs("mailBtn"));
    stopMailBadge();
    if (qs("mailSection") && !qs("mailSection").classList.contains("hidden")) setActiveSection("homeSection");
  } else {
    show(qs("mailBtn"));
    if (currentUser) startMailBadge();
    else stopMailBadge();
  }

  renderHouses(housesCache);
});