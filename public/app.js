import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, signOut, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore, doc, setDoc, getDoc, collection, query, orderBy, onSnapshot, addDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBiCoLjNyvUdhIDQZ4BVT8IMQH-qvPyt9I",
  authDomain: "deepwork-3b119.firebaseapp.com",
  projectId: "deepwork-3b119",
  storageBucket: "deepwork-3b119.firebasestorage.app",
  messagingSenderId: "359360382922",
  appId: "1:359360382922:web:882c4aac94d5b1435bb133"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null, currentUsername = null, selectedChatUser = null, selectedChatUsername = null;
let unsubscribeMessages = null;

window.switchTab = function(tabName) {
  document.querySelectorAll('.room').forEach(r => r.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('room-' + tabName).classList.add('active');
  const navBtn = document.getElementById('nav-' + tabName);
  if(navBtn) navBtn.classList.add('active');
  const titles = {
    home: { t: "DeepWork", s: "Your all-in-one workspace" },
    chat: { t: "Messages", s: "Chat with your friends" },
    friends: { t: "Friends", s: "Manage your contacts" },
    music: { t: "Music Player", s: "Play audio from your device" },
    notes: { t: "Notes & Diary", s: "Jot down your thoughts" },
    calc: { t: "Calculator", s: "Quick math" }
  };
  if(titles[tabName]) {
    document.getElementById('header-title').textContent = titles[tabName].t;
    document.getElementById('header-subtitle').textContent = titles[tabName].s;
  }
};

const authError = document.getElementById('auth-error');
function showError(msg) { authError.textContent = msg.replace('Firebase: ', ''); authError.style.display = 'block'; setTimeout(() => authError.style.display = 'none', 4000); }

document.getElementById('btn-login').onclick = async () => {
  const email = document.getElementById('auth-email').value.trim();
  const pass = document.getElementById('auth-pass').value;
  if(!email || !pass) return showError("Fill in all fields");
  try { await signInWithEmailAndPassword(auth, email, pass); } catch (e) { showError(e.message); }
};

document.getElementById('btn-signup').onclick = () => {
  const userInp = document.getElementById('auth-username');
  if(userInp.style.display === 'none') { userInp.style.display = 'block'; document.getElementById('btn-signup').textContent = "Confirm Sign Up"; return; }
  const email = document.getElementById('auth-email').value.trim();
  const pass = document.getElementById('auth-pass').value;
  const user = userInp.value.trim().toLowerCase();
  if(!email || pass.length < 6 || !user) return showError("Fill all fields, password 6+ chars");
  createUserWithEmailAndPassword(auth, email, pass).then(async (cred) => {
    await setDoc(doc(db, "usernames", user), { email, uid: cred.user.uid });
    await setDoc(doc(db, "users", cred.user.uid), { username: user, email });
    sendEmailVerification(cred.user);
  }).catch(e => showError(e.message));
};

document.getElementById('btn-google').onclick = async () => {
  try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) { showError(e.message); }
};

document.getElementById('btn-forgot').onclick = async () => {
  const email = document.getElementById('auth-email').value.trim();
  if(!email) return showError("Enter email first");
  try { await sendPasswordResetEmail(auth, email); showError("Reset link sent!"); } catch(e) { showError(e.message); }
};

onAuthStateChanged(auth, async (user) => {
  if (user) {
    if (user.providerData[0].providerId === 'password' && !user.emailVerified) {
      document.getElementById('auth-forms').style.display = 'none';
      document.getElementById('verify-screen').style.display = 'block';
      document.getElementById('verify-email').textContent = user.email;
      return;
    }
    currentUser = user;
    const userDoc = await getDoc(doc(db, "users", user.uid));
    currentUsername = userDoc.exists() ? userDoc.data().username : user.email.split('@')[0];
    
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('main-app').style.display = 'flex';
    loadFriends();
  } else {
    document.getElementById('login-screen').style.display = 'grid';
    document.getElementById('main-app').style.display = 'none';
  }
});

const chatImgPicker = document.getElementById('chatImgPicker');
chatImgPicker.onchange = (e) => {
  const file = e.target.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 800; canvas.height = img.height * (800 / img.width);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      sendMessage('📷 [Image]', canvas.toDataURL('image/jpeg', 0.6));
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
  e.target.value = ''; 
};

document.getElementById('searchInput').addEventListener('keypress', async (e) => {
  if (e.key === 'Enter') {
    const targetName = e.target.value.trim().toLowerCase().replace('@','');
    if(!targetName) return;
    const docSnap = await getDoc(doc(db, "usernames", targetName));
    if(docSnap.exists()) {
      selectedChatUser = docSnap.data().uid;
      selectedChatUsername = targetName;
      document.getElementById('chatWindow').style.display = 'flex';
      document.getElementById('chatEmpty').style.display = 'none';
      document.getElementById('chatName').textContent = '@' + targetName;
      loadMessages();
      e.target.value = '';
      e.target.blur();
    } else { alert("User not found"); }
  }
});

function loadMessages() {
  if (unsubscribeMessages) unsubscribeMessages();
  const chatId = [currentUser.uid, selectedChatUser].sort().join('_');
  const q = query(collection(db, "chats", chatId, "messages"), orderBy("createdAt", "asc"));
  unsubscribeMessages = onSnapshot(q, (snap) => {
    const msgList = document.getElementById('msgList');
    msgList.innerHTML = '';
    snap.forEach(doc => {
      const m = doc.data();
      const el = document.createElement('div');
      el.className = `msg ${m.senderId === currentUser.uid ? 'me' : 'them'}`;
      if(m.image) el.innerHTML = `${m.text} <br><img src="${m.image}">`;
      else el.textContent = m.text;
      msgList.appendChild(el);
    });
    msgList.scrollTop = msgList.scrollHeight;
  });
}

async function sendMessage(text, image=null) {
  if(!text && !image) return;
  const chatId = [currentUser.uid, selectedChatUser].sort().join('_');
  await addDoc(collection(db, "chats", chatId, "messages"), { senderId: currentUser.uid, text, image, createdAt: serverTimestamp() });
}

document.getElementById('sendBtn').onclick = () => {
  const inp = document.getElementById('msgInput');
  if(inp.value.trim()) { sendMessage(inp.value.trim()); inp.value = ''; }
};
document.getElementById('msgInput').addEventListener('keypress', (e) => {
  if(e.key === 'Enter') document.getElementById('sendBtn').click();
});

window.addFriend = async () => {
  const inp = document.getElementById('addFriendInput');
  const targetName = inp.value.trim().toLowerCase().replace('@','');
  if(!targetName || targetName === currentUsername) return;
  const docSnap = await getDoc(doc(db, "usernames", targetName));
  if(docSnap.exists()) {
    const targetUid = docSnap.data().uid;
    await setDoc(doc(db, "users", currentUser.uid, "friendsList", targetUid), { username: targetName });
    await setDoc(doc(db, "users", targetUid, "friendsList", currentUser.uid), { username: currentUsername });
    inp.value = '';
    alert("Friend added!");
  } else { alert("User not found"); }
};

function loadFriends() {
  onSnapshot(collection(db, "users", currentUser.uid, "friendsList"), (snap) => {
    const list = document.getElementById('friendsList');
    list.innerHTML = '';
    if(snap.empty) list.innerHTML = '<p style="color:var(--muted); text-align:center; margin-top:20px;">No friends yet.</p>';
    snap.forEach(doc => {
      const f = doc.data();
      const el = document.createElement('div');
      el.className = 'friend-card';
      el.innerHTML = `<div class="avatar">${f.username[0].toUpperCase()}</div><div style="flex:1;"><h4>@${f.username}</h4></div><i class="fa-solid fa-comment" style="color:var(--accent)"></i>`;
      el.onclick = () => {
        switchTab('chat');
        document.getElementById('searchInput').value = f.username;
        document.getElementById('searchInput').dispatchEvent(new KeyboardEvent('keypress', {'key': 'Enter'}));
      };
      list.appendChild(el);
    });
  });
}

const musicPicker = document.getElementById('musicPicker');
const audioPlayer = document.getElementById('audioPlayer');
musicPicker.onchange = (e) => {
  const files = Array.from(e.target.files);
  const playlist = document.getElementById('playlist');
  document.getElementById('audioPlayerContainer').style.display = 'block';
  playlist.innerHTML = '<h4>Your Playlist</h4>';
  files.forEach((file) => {
    const url = URL.createObjectURL(file);
    const div = document.createElement('div');
    div.style.cssText = "padding:10px; border-bottom:1px solid var(--line); cursor:pointer; display:flex; align-items:center; gap:10px;";
    div.innerHTML = `<i class="fa-solid fa-play" style="color:var(--accent)"></i> <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${file.name}</span>`;
    div.onclick = () => { audioPlayer.src = url; audioPlayer.play(); };
    playlist.appendChild(div);
  });
};

window.saveNote = () => {
  const text = document.getElementById('noteInput').value.trim();
  if(!text) return;
  const notes = JSON.parse(localStorage.getItem('dw_notes') || '[]');
  notes.unshift({ text, date: new Date().toLocaleString() });
  localStorage.setItem('dw_notes', JSON.stringify(notes));
  document.getElementById('noteInput').value = '';
  renderNotes();
};

function renderNotes() {
  const list = document.getElementById('notesList');
  const notes = JSON.parse(localStorage.getItem('dw_notes') || '[]');
  list.innerHTML = '';
  notes.forEach((n, i) => {
    const el = document.createElement('div');
    el.className = 'card';
    el.innerHTML = `<p style="font-size:12px; color:var(--muted); margin-bottom:5px;">${n.date}</p><p>${n.text}</p><button onclick="deleteNote(${i})" style="background:none; border:none; color:var(--danger); font-size:12px; margin-top:10px;">Delete</button>`;
    list.appendChild(el);
  });
}
window.deleteNote = (index) => {
  const notes = JSON.parse(localStorage.getItem('dw_notes') || '[]');
  notes.splice(index, 1);
  localStorage.setItem('dw_notes', JSON.stringify(notes));
  renderNotes();
};
renderNotes(); 

const calcDisplay = document.getElementById('calc-display');
window.calcInput = (val) => calcDisplay.value += val;
window.calcClear = () => calcDisplay.value = '';
window.calcDelete = () => calcDisplay.value = calcDisplay.value.slice(0, -1);
window.calcCalculate = () => {
  try { calcDisplay.value = eval(calcDisplay.value); } 
  catch { calcDisplay.value = 'Error'; setTimeout(calcClear, 1000); }
};
