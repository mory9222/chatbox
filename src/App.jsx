import { useEffect, useMemo, useRef, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import CameraAltRoundedIcon from '@mui/icons-material/CameraAltRounded'
import AddRoundedIcon from '@mui/icons-material/AddRounded'
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded'
import CloseRoundedIcon from '@mui/icons-material/CloseRounded'
import EditRoundedIcon from '@mui/icons-material/EditRounded'
import ImageRoundedIcon from '@mui/icons-material/ImageRounded'
import MicRoundedIcon from '@mui/icons-material/MicRounded'
import PersonRoundedIcon from '@mui/icons-material/PersonRounded'
import SaveRoundedIcon from '@mui/icons-material/SaveRounded'
import StopCircleRoundedIcon from '@mui/icons-material/StopCircleRounded'
import TextFieldsRoundedIcon from '@mui/icons-material/TextFieldsRounded'
import VideocamRoundedIcon from '@mui/icons-material/VideocamRounded'
import { auth, db, googleProvider, storage } from '../firebase'
import './App.css'

const getChatId = (uidA, uidB) => [uidA, uidB].sort().join('_')

const toMillis = (value) => {
  if (!value) return 0
  if (typeof value?.toMillis === 'function') return value.toMillis()
  return 0
}

const formatDateTime = (value) => {
  if (!value || typeof value?.toDate !== 'function') return ''
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(value.toDate())
}

const formatTime = (value) => {
  if (!value || typeof value?.toDate !== 'function') return ''
  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(value.toDate())
}

const getInitials = (user) => {
  const a = user?.firstName?.[0] || ''
  const b = user?.lastName?.[0] || ''
  return (a + b || 'U').toUpperCase()
}

const sanitizeName = (name) => (name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_')

const toFriendlyError = (err) => {
  const code = err?.code || ''
  if (code.includes('storage/unauthorized')) {
    return 'Upload refusé: vérifie les règles Firebase Storage.'
  }
  if (code.includes('permission-denied')) {
    return 'Accès refusé: vérifie les règles Firestore/Storage.'
  }
  return err?.message || 'Erreur pendant l’envoi.'
}

const formatAudioDuration = (seconds) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00'
  const total = Math.round(seconds)
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

function AppShell() {
  const [authUser, setAuthUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let unsubscribeProfile = () => {}
    let removePresenceListeners = () => {}

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      removePresenceListeners()
      unsubscribeProfile()

      if (!user) {
        setAuthUser(null)
        setProfile(null)
        setLoading(false)
        return
      }

      setAuthUser(user)
      const userRef = doc(db, 'users', user.uid)

      await setDoc(
        userRef,
        {
          uid: user.uid,
          email: user.email || '',
          firstName: user.displayName?.split(' ')?.[0] || '',
          lastName: user.displayName?.split(' ')?.slice(1).join(' ') || '',
          photoURL: user.photoURL || '',
          online: true,
          lastSeenAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true },
      )

      unsubscribeProfile = onSnapshot(userRef, (snap) => {
        setProfile(snap.exists() ? snap.data() : null)
        setLoading(false)
      })

      const setOnline = () =>
        updateDoc(userRef, {
          online: true,
          lastSeenAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {})

      const setOffline = () =>
        updateDoc(userRef, {
          online: false,
          lastSeenAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {})

      const onVisibility = () => {
        if (document.visibilityState === 'visible') setOnline()
        else setOffline()
      }

      window.addEventListener('beforeunload', setOffline)
      document.addEventListener('visibilitychange', onVisibility)
      removePresenceListeners = () => {
        window.removeEventListener('beforeunload', setOffline)
        document.removeEventListener('visibilitychange', onVisibility)
      }
    })

    return () => {
      removePresenceListeners()
      unsubscribeProfile()
      unsubscribeAuth()
    }
  }, [])

  if (loading) return <div className="center-screen">Chargement...</div>

  return (
    <Routes>
      <Route
        path="/login"
        element={authUser ? <Navigate to="/chat" replace /> : <AuthPage mode="login" />}
      />
      <Route
        path="/signup"
        element={authUser ? <Navigate to="/chat" replace /> : <AuthPage mode="signup" />}
      />
      <Route
        path="/chat"
        element={
          authUser ? (
            <ChatPage currentUser={authUser} profile={profile} />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
      <Route path="*" element={<Navigate to={authUser ? '/chat' : '/login'} replace />} />
    </Routes>
  )
}

function AuthPage({ mode }) {
  const navigate = useNavigate()
  const isSignup = mode === 'signup'
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    address: '',
    phone: '',
    age: '',
    description: '',
    email: '',
    password: '',
  })
  const [profilePhoto, setProfilePhoto] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const onChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  const onSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setBusy(true)

    try {
      if (isSignup) {
        const credentials = await createUserWithEmailAndPassword(auth, form.email.trim(), form.password)
        let photoURL = ''

        if (profilePhoto) {
          const profileRef = ref(storage, `profiles/${credentials.user.uid}/${Date.now()}-${profilePhoto.name}`)
          await uploadBytes(profileRef, profilePhoto)
          photoURL = await getDownloadURL(profileRef)
        }

        await updateProfile(credentials.user, {
          displayName: `${form.firstName.trim()} ${form.lastName.trim()}`,
          photoURL,
        }).catch(() => {})

        await setDoc(doc(db, 'users', credentials.user.uid), {
          uid: credentials.user.uid,
          email: form.email.trim(),
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          address: form.address.trim(),
          phone: form.phone.trim(),
          age: form.age ? Number(form.age) : null,
          description: form.description.trim(),
          provider: 'password',
          online: true,
          photoURL,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lastSeenAt: serverTimestamp(),
        })
      } else {
        await signInWithEmailAndPassword(auth, form.email.trim(), form.password)
      }

      navigate('/chat', { replace: true })
    } catch (err) {
      setError(err?.message || 'Erreur de connexion')
    } finally {
      setBusy(false)
    }
  }

  const onGoogleLogin = async () => {
    setError('')
    setBusy(true)
    try {
      const credentials = await signInWithPopup(auth, googleProvider)
      const current = credentials.user

      await setDoc(
        doc(db, 'users', current.uid),
        {
          uid: current.uid,
          email: current.email || '',
          firstName: current.displayName?.split(' ')?.[0] || '',
          lastName: current.displayName?.split(' ')?.slice(1).join(' ') || '',
          address: '',
          phone: '',
          age: null,
          description: '',
          provider: 'google',
          photoURL: current.photoURL || '',
          online: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lastSeenAt: serverTimestamp(),
        },
        { merge: true },
      )

      navigate('/chat', { replace: true })
    } catch (err) {
      setError(err?.message || 'Connexion Google impossible')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-wrapper">
      <form className="auth-card" onSubmit={onSubmit}>
        <h1>{isSignup ? 'Créer un compte' : 'Connexion'}</h1>
        <p className="auth-subtitle">Chatbox priver de Mory Tounkara</p>

        {isSignup && (
          <>
            <input name="firstName" placeholder="Prénom" value={form.firstName} onChange={onChange} required />
            <input name="lastName" placeholder="Nom" value={form.lastName} onChange={onChange} required />
            <input name="address" placeholder="Adresse" value={form.address} onChange={onChange} required />
            <input name="phone" placeholder="Numéro" value={form.phone} onChange={onChange} required />
            <input
              name="age"
              type="number"
              min="1"
              placeholder="Âge"
              value={form.age}
              onChange={onChange}
              required
            />
            <textarea
              name="description"
              placeholder="Description"
              value={form.description}
              onChange={onChange}
              rows={3}
              required
            />
            <input
              type="file"
              accept="image/*"
              onChange={(event) => setProfilePhoto(event.target.files?.[0] || null)}
            />
          </>
        )}

        <input name="email" type="email" placeholder="Email" value={form.email} onChange={onChange} required />
        <input
          name="password"
          type="password"
          placeholder="Mot de passe"
          value={form.password}
          onChange={onChange}
          required
        />

        {error ? <p className="error-text">{error}</p> : null}

        <button className="primary-btn" type="submit" disabled={busy}>
          {busy ? 'Veuillez patienter...' : isSignup ? 'Créer le compte' : 'Se connecter'}
        </button>

        <button className="secondary-btn" type="button" onClick={onGoogleLogin} disabled={busy}>
          Continuer avec Google
        </button>

        <p className="switch-auth">
          {isSignup ? 'Déjà un compte ?' : "Pas encore de compte ?"}{' '}
          <button
            className="link-btn"
            type="button"
            onClick={() => navigate(isSignup ? '/login' : '/signup')}
          >
            {isSignup ? 'Connexion' : 'Inscription'}
          </button>
        </p>
      </form>
    </div>
  )
}

function ChatPage({ currentUser, profile }) {
  const [users, setUsers] = useState([])
  const [chats, setChats] = useState([])
  const [friendships, setFriendships] = useState([])
  const [statuses, setStatuses] = useState([])
  const [selectedUserId, setSelectedUserId] = useState('')
  const [messages, setMessages] = useState([])
  const [text, setText] = useState('')
  const [file, setFile] = useState(null)
  const [activeTab, setActiveTab] = useState('chats')
  const [showUserProfile, setShowUserProfile] = useState(false)
  const [showMyProfile, setShowMyProfile] = useState(false)
  const [directoryProfileUser, setDirectoryProfileUser] = useState(null)
  const [showEditProfile, setShowEditProfile] = useState(false)
  const [statusForm, setStatusForm] = useState({
    type: 'text',
    text: '',
    caption: '',
    file: null,
    textBgColor: '#1f3f82',
  })
  const [showStatusComposer, setShowStatusComposer] = useState(false)
  const [statusViewer, setStatusViewer] = useState({ open: false, userId: '', index: 0 })
  const [statusFilePreviewUrl, setStatusFilePreviewUrl] = useState('')
  const [statusFilePreviewType, setStatusFilePreviewType] = useState('')
  const [editProfileForm, setEditProfileForm] = useState({
    firstName: profile?.firstName || '',
    lastName: profile?.lastName || '',
    description: profile?.description || '',
    photoFile: null,
  })
  const [busy, setBusy] = useState(false)
  const [voiceBlob, setVoiceBlob] = useState(null)
  const [voiceMimeType, setVoiceMimeType] = useState('audio/webm')
  const [isRecording, setIsRecording] = useState(false)
  const [isPreparingVoice, setIsPreparingVoice] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [sendError, setSendError] = useState('')
  const [filePreviewUrl, setFilePreviewUrl] = useState('')
  const [filePreviewType, setFilePreviewType] = useState('')
  const [voicePreviewUrl, setVoicePreviewUrl] = useState('')
  const [voiceDurationSec, setVoiceDurationSec] = useState(0)
  const [showCameraOptions, setShowCameraOptions] = useState(false)
  const [cameraModal, setCameraModal] = useState({ open: false, mode: 'photo' })
  const [cameraError, setCameraError] = useState('')
  const [isCameraRecording, setIsCameraRecording] = useState(false)
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= 920)
  const [showMobileChat, setShowMobileChat] = useState(false)
  const messagesBottomRef = useRef(null)
  const messageInputRef = useRef(null)
  const fileInputRef = useRef(null)
  const cameraMenuRef = useRef(null)
  const photoCaptureInputRef = useRef(null)
  const videoCaptureInputRef = useRef(null)
  const cameraVideoRef = useRef(null)
  const cameraStreamRef = useRef(null)
  const cameraRecorderRef = useRef(null)
  const cameraChunksRef = useRef([])
  const cameraCancelRef = useRef(false)
  const mediaRecorderRef = useRef(null)
  const audioChunksRef = useRef([])

  useEffect(() => {
    setEditProfileForm({
      firstName: profile?.firstName || '',
      lastName: profile?.lastName || '',
      description: profile?.description || '',
      photoFile: null,
    })
  }, [profile])

  useEffect(() => {
    const onResize = () => {
      const mobile = window.innerWidth <= 920
      setIsMobile(mobile)
      if (!mobile) setShowMobileChat(false)
    }

    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const onClickOutside = (event) => {
      if (!cameraMenuRef.current?.contains(event.target)) {
        setShowCameraOptions(false)
      }
    }

    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  useEffect(() => {
    return () => {
      if (cameraRecorderRef.current && cameraRecorderRef.current.state !== 'inactive') {
        cameraCancelRef.current = true
        cameraRecorderRef.current.stop()
      }
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((track) => track.stop())
        cameraStreamRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!file) {
      setFilePreviewUrl('')
      setFilePreviewType('')
      return
    }

    if (!file.type?.startsWith('image/') && !file.type?.startsWith('video/')) {
      setFilePreviewUrl('')
      setFilePreviewType('')
      return
    }

    const objectUrl = URL.createObjectURL(file)
    setFilePreviewUrl(objectUrl)
    setFilePreviewType(file.type.startsWith('video/') ? 'video' : 'image')
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  useEffect(() => {
    if (!voiceBlob) {
      setVoicePreviewUrl('')
      setVoiceDurationSec(0)
      return
    }

    const objectUrl = URL.createObjectURL(voiceBlob)
    setVoicePreviewUrl(objectUrl)

    const probe = new Audio(objectUrl)
    const onMeta = () => setVoiceDurationSec(probe.duration || 0)
    probe.addEventListener('loadedmetadata', onMeta)
    probe.load()

    return () => {
      probe.removeEventListener('loadedmetadata', onMeta)
      URL.revokeObjectURL(objectUrl)
    }
  }, [voiceBlob])

  useEffect(() => {
    const selectedFile = statusForm.file
    if (!selectedFile) {
      setStatusFilePreviewUrl('')
      setStatusFilePreviewType('')
      return
    }

    if (!selectedFile.type?.startsWith('image/') && !selectedFile.type?.startsWith('video/')) {
      setStatusFilePreviewUrl('')
      setStatusFilePreviewType('')
      return
    }

    const objectUrl = URL.createObjectURL(selectedFile)
    setStatusFilePreviewUrl(objectUrl)
    setStatusFilePreviewType(selectedFile.type.startsWith('video/') ? 'video' : 'image')

    return () => URL.revokeObjectURL(objectUrl)
  }, [statusForm.file])

  useEffect(() => {
    const usersQuery = query(collection(db, 'users'), orderBy('firstName'))
    const unsubscribe = onSnapshot(usersQuery, (snap) => {
      const list = snap.docs.map((item) => ({ id: item.id, ...item.data() }))
      setUsers(list.filter((item) => item.uid !== currentUser.uid))
    })
    return () => unsubscribe()
  }, [currentUser.uid])

  useEffect(() => {
    const chatsQuery = query(collection(db, 'chats'), where('participants', 'array-contains', currentUser.uid))
    const unsubscribe = onSnapshot(chatsQuery, (snap) => {
      const list = snap.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt))
      setChats(list)
    })
    return () => unsubscribe()
  }, [currentUser.uid])

  useEffect(() => {
    const friendshipsQuery = query(
      collection(db, 'friendships'),
      where('members', 'array-contains', currentUser.uid),
    )
    const unsubscribe = onSnapshot(friendshipsQuery, (snap) => {
      setFriendships(snap.docs.map((item) => ({ id: item.id, ...item.data() })))
    })
    return () => unsubscribe()
  }, [currentUser.uid])

  useEffect(() => {
    const statusesQuery = query(collection(db, 'statuses'), orderBy('createdAt', 'desc'))
    const unsubscribe = onSnapshot(statusesQuery, (snap) => {
      const now = Date.now()
      const list = snap.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.userId === currentUser.uid || Number(item.expiresAt || 0) > now)
      setStatuses(list)
    })
    return () => unsubscribe()
  }, [currentUser.uid])

  const selectedUser = useMemo(
    () => users.find((item) => item.uid === selectedUserId) || null,
    [selectedUserId, users],
  )

  const getFriendship = (targetUid) => friendships.find((item) => item.id === getChatId(currentUser.uid, targetUid))

  const selectedFriendship = useMemo(
    () => (selectedUser ? getFriendship(selectedUser.uid) : null),
    [selectedUser, friendships],
  )

  const isBlockedConversation =
    selectedFriendship?.status === 'blocked' && selectedFriendship?.blockedBy !== currentUser.uid
  const canChat =
    selectedUser && selectedFriendship?.status === 'accepted' && selectedFriendship?.blockedBy !== selectedUser?.uid

  const usersSorted = useMemo(() => {
    const rankByChat = (user) => {
      const chat = chats.find((item) => item.id === getChatId(currentUser.uid, user.uid))
      return toMillis(chat?.updatedAt)
    }

    return [...users].sort((a, b) => {
      const r = rankByChat(b) - rankByChat(a)
      if (r !== 0) return r
      return `${a.firstName || ''} ${a.lastName || ''}`.localeCompare(`${b.firstName || ''} ${b.lastName || ''}`)
    })
  }, [users, chats, currentUser.uid])

  const acceptedUsersSorted = useMemo(
    () => usersSorted.filter((item) => getFriendship(item.uid)?.status === 'accepted'),
    [usersSorted, friendships],
  )

  const incomingInvites = useMemo(
    () => friendships.filter((item) => item.status === 'pending' && item.requesterId !== currentUser.uid),
    [friendships, currentUser.uid],
  )

  const acceptedFriendIds = useMemo(() => {
    const ids = new Set()
    friendships.forEach((item) => {
      if (item.status !== 'accepted') return
      const friendUid = item.members?.find((memberUid) => memberUid !== currentUser.uid)
      if (friendUid) ids.add(friendUid)
    })
    return ids
  }, [friendships, currentUser.uid])

  const statusGroups = useMemo(() => {
    const groups = new Map()
    statuses
      .filter((status) => status.userId === currentUser.uid || acceptedFriendIds.has(status.userId))
      .forEach((status) => {
        if (!groups.has(status.userId)) groups.set(status.userId, [])
        groups.get(status.userId).push(status)
      })

    return Array.from(groups.entries())
      .map(([userId, items]) => {
        const sortedItems = [...items].sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt))
        return {
          userId,
          items: sortedItems,
          latest: sortedItems[sortedItems.length - 1],
        }
      })
      .sort((a, b) => toMillis(b.latest?.createdAt) - toMillis(a.latest?.createdAt))
  }, [statuses, acceptedFriendIds, currentUser.uid])

  const myStatusGroup = useMemo(
    () => statusGroups.find((group) => group.userId === currentUser.uid) || null,
    [statusGroups, currentUser.uid],
  )

  const friendsStatusGroups = useMemo(
    () => statusGroups.filter((group) => group.userId !== currentUser.uid),
    [statusGroups, currentUser.uid],
  )

  const activeStatusGroup = useMemo(
    () => statusGroups.find((group) => group.userId === statusViewer.userId) || null,
    [statusGroups, statusViewer.userId],
  )

  const viewedStatus = activeStatusGroup ? activeStatusGroup.items[statusViewer.index] || null : null

  useEffect(() => {
    if (!statusViewer.open) return
    if (!activeStatusGroup) {
      setStatusViewer({ open: false, userId: '', index: 0 })
      return
    }
    if (statusViewer.index > activeStatusGroup.items.length - 1) {
      setStatusViewer((prev) => ({ ...prev, index: Math.max(activeStatusGroup.items.length - 1, 0) }))
    }
  }, [statusViewer.open, statusViewer.index, activeStatusGroup])

  const selectedChatId = useMemo(() => {
    if (!selectedUserId) return ''
    return getChatId(currentUser.uid, selectedUserId)
  }, [currentUser.uid, selectedUserId])

  useEffect(() => {
    if (!selectedChatId) {
      setMessages([])
      return
    }

    const messagesQuery = query(collection(db, 'chats', selectedChatId, 'messages'), orderBy('createdAt', 'asc'))

    const unsubscribe = onSnapshot(messagesQuery, async (snap) => {
      const list = snap.docs.map((item) => ({ id: item.id, ...item.data() }))
      setMessages(list)

      const unreadIncoming = list.filter((message) => message.senderId !== currentUser.uid && !message.readAt)

      await Promise.all(
        unreadIncoming.map((message) =>
          updateDoc(doc(db, 'chats', selectedChatId, 'messages', message.id), {
            deliveredAt: message.deliveredAt || serverTimestamp(),
            readAt: serverTimestamp(),
          }),
        ),
      ).catch(() => {})

      if (unreadIncoming.length) {
        await updateDoc(doc(db, 'chats', selectedChatId), {
          [`unreadCounts.${currentUser.uid}`]: 0,
        }).catch(() => {})
      }
    })

    return () => unsubscribe()
  }, [currentUser.uid, selectedChatId])

  useEffect(() => {
    messagesBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    const el = messageInputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [text])

  const getChatMeta = (targetUid) => {
    const chatId = getChatId(currentUser.uid, targetUid)
    return chats.find((chat) => chat.id === chatId)
  }

  const sendMessage = async () => {
    if (!selectedUser || busy || !canChat || isRecording || isPreparingVoice) return
    if (!text.trim() && !file && !voiceBlob) return

    setBusy(true)
    setSendError('')
    try {
      const chatId = getChatId(currentUser.uid, selectedUser.uid)
      const chatRef = doc(db, 'chats', chatId)
      const chatSnap = await getDoc(chatRef)

      if (!chatSnap.exists()) {
        await setDoc(chatRef, {
          participants: [currentUser.uid, selectedUser.uid].sort(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lastMessage: '',
          lastMessageAt: serverTimestamp(),
          unreadCounts: {
            [currentUser.uid]: 0,
            [selectedUser.uid]: 0,
          },
        })
      }

      let fileUrl = ''
      let fileName = ''
      let fileType = ''
      let audioUrl = ''

      if (file) {
        const path = `chat-files/${chatId}/${Date.now()}-${sanitizeName(file.name)}`
        const fileRef = ref(storage, path)
        await uploadBytes(fileRef, file)
        fileUrl = await getDownloadURL(fileRef)
        fileName = file.name
        fileType = file.type || 'application/octet-stream'
      }

      if (voiceBlob) {
        const extension = voiceMimeType.includes('mp4') ? 'm4a' : 'webm'
        const path = `chat-audios/${chatId}/${Date.now()}-voice.${extension}`
        const audioRef = ref(storage, path)
        await uploadBytes(audioRef, voiceBlob, { contentType: voiceMimeType })
        audioUrl = await getDownloadURL(audioRef)
      }

      const recipientOnline = Boolean(selectedUser.online)
      const cleanText = text.trim()

      await addDoc(collection(db, 'chats', chatId, 'messages'), {
        senderId: currentUser.uid,
        recipientId: selectedUser.uid,
        text: cleanText,
        fileUrl,
        fileName,
        fileType,
        audioUrl,
        createdAt: serverTimestamp(),
        deliveredAt: recipientOnline ? serverTimestamp() : null,
        readAt: null,
      })

      await updateDoc(chatRef, {
        updatedAt: serverTimestamp(),
        lastMessage: cleanText || (fileName ? `Fichier: ${fileName}` : audioUrl ? '🎤 Message vocal' : ''),
        lastMessageAt: serverTimestamp(),
        [`unreadCounts.${selectedUser.uid}`]: increment(1),
        [`unreadCounts.${currentUser.uid}`]: 0,
      })

      setText('')
      setFile(null)
      setVoiceBlob(null)
      setVoiceError('')
      if (fileInputRef.current) fileInputRef.current.value = ''
    } catch (err) {
      console.error(err)
      setSendError(toFriendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const startVoiceRecording = async () => {
    if (isRecording || busy || !canChat) return
    try {
      if (!navigator?.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setVoiceError('Vocal non supporté sur ce navigateur')
        return
      }

      setVoiceError('')
      setVoiceBlob(null)
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
      const mimeType =
        candidates.find((type) => MediaRecorder.isTypeSupported?.(type)) ||
        ''

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      setVoiceMimeType(recorder.mimeType || mimeType || 'audio/webm')
      audioChunksRef.current = []

      recorder.ondataavailable = (event) => {
        if (event.data?.size > 0) audioChunksRef.current.push(event.data)
      }

      recorder.onerror = () => {
        setIsPreparingVoice(false)
        setIsRecording(false)
        setVoiceError('Erreur pendant l’enregistrement vocal')
        stream.getTracks().forEach((track) => track.stop())
      }

      recorder.onstop = () => {
        if (!audioChunksRef.current.length) {
          setVoiceError('Aucun son détecté. Réessaie.')
          setVoiceBlob(null)
          setIsPreparingVoice(false)
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        const blobType = recorder.mimeType || audioChunksRef.current?.[0]?.type || 'audio/webm'
        const blob = new Blob(audioChunksRef.current, { type: blobType })
        if (!blob.size) {
          setVoiceError('Vocal vide. Réessaie.')
          setVoiceBlob(null)
          setIsPreparingVoice(false)
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        setVoiceMimeType(blobType)
        setVoiceBlob(blob)
        setIsPreparingVoice(false)
        mediaRecorderRef.current = null
        stream.getTracks().forEach((track) => track.stop())
      }

      mediaRecorderRef.current = recorder
      recorder.start()
      setIsRecording(true)
    } catch (err) {
      console.error(err)
      setIsPreparingVoice(false)
      setIsRecording(false)
      setVoiceError('Micro refusé ou indisponible')
    }
  }

  const stopVoiceRecording = () => {
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      setIsPreparingVoice(true)
      recorder.stop()
    }
    setIsRecording(false)
  }

  const onSelectFile = (event) => {
    const selected = event.target.files?.[0] || null
    setFile(selected)
    setSendError('')
    setShowCameraOptions(false)
  }

  const stopCameraStream = () => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop())
      cameraStreamRef.current = null
    }
    if (cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = null
    }
  }

  const closeCameraModal = () => {
    const recorder = cameraRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      cameraCancelRef.current = true
      recorder.stop()
      return
    }

    setIsCameraRecording(false)
    setCameraError('')
    setCameraModal((prev) => ({ ...prev, open: false }))
    stopCameraStream()
  }

  const getCameraStreamWithFallback = async (mode) => {
    const attempts = mode === 'video'
      ? [
          { video: { facingMode: { ideal: 'environment' } }, audio: { echoCancellation: true } },
          { video: { facingMode: { ideal: 'user' } }, audio: { echoCancellation: true } },
          { video: true, audio: true },
          { video: { facingMode: { ideal: 'environment' } }, audio: false },
          { video: true, audio: false },
        ]
      : [
          { video: { facingMode: { ideal: 'environment' } }, audio: false },
          { video: { facingMode: { ideal: 'user' } }, audio: false },
          { video: true, audio: false },
        ]

    let lastError = null
    for (const constraints of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints)
      } catch (err) {
        lastError = err
      }
    }

    throw lastError || new Error('CAMERA_UNAVAILABLE')
  }

  const openCameraCapture = async (mode) => {
    if (!navigator?.mediaDevices?.getUserMedia) {
      setSendError('Caméra indisponible en mode direct. Ouverture du mode caméra...')
      if (mode === 'photo') photoCaptureInputRef.current?.click()
      if (mode === 'video') videoCaptureInputRef.current?.click()
      setShowCameraOptions(false)
      return
    }

    if (!window.isSecureContext) {
      setSendError('Caméra directe bloquée: utilise HTTPS ou localhost. Ouverture du mode caméra...')
      if (mode === 'photo') photoCaptureInputRef.current?.click()
      if (mode === 'video') videoCaptureInputRef.current?.click()
      setShowCameraOptions(false)
      return
    }

    try {
      setShowCameraOptions(false)
      setCameraError('')
      setIsCameraRecording(false)

      const stream = await getCameraStreamWithFallback(mode)

      cameraStreamRef.current = stream
      setCameraModal({ open: true, mode })

      setTimeout(() => {
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream
          cameraVideoRef.current.play().catch(() => {})
        }
      }, 0)
    } catch (err) {
      console.error(err)
      const code = err?.name || ''
      if (code === 'NotAllowedError') {
        setSendError('Permission caméra refusée. Autorise la caméra dans le navigateur.')
      } else if (code === 'NotFoundError') {
        setSendError('Caméra directe indisponible. Ouverture de l’appareil photo du téléphone...')
      } else {
        setSendError('Impossible d’ouvrir la caméra directe. Ouverture du mode caméra...')
      }

      if (mode === 'photo') photoCaptureInputRef.current?.click()
      if (mode === 'video') videoCaptureInputRef.current?.click()
    }
  }

  const capturePhotoFromCamera = () => {
    const video = cameraVideoRef.current
    if (!video) return

    const width = video.videoWidth || 1280
    const height = video.videoHeight || 720
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return

    context.drawImage(video, 0, 0, width, height)
    canvas.toBlob(
      (blob) => {
        if (!blob) return
        const imageFile = new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' })
        setFile(imageFile)
        closeCameraModal()
      },
      'image/jpeg',
      0.92,
    )
  }

  const toggleVideoRecording = () => {
    if (isCameraRecording) {
      const recorder = cameraRecorderRef.current
      if (recorder && recorder.state !== 'inactive') recorder.stop()
      setIsCameraRecording(false)
      return
    }

    const stream = cameraStreamRef.current
    if (!stream) return
    if (typeof MediaRecorder === 'undefined') {
      setCameraError('Enregistrement vidéo non supporté sur ce navigateur.')
      return
    }

    const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported?.(type)) || ''
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)

    cameraChunksRef.current = []
    cameraCancelRef.current = false

    recorder.ondataavailable = (event) => {
      if (event.data?.size > 0) cameraChunksRef.current.push(event.data)
    }

    recorder.onerror = () => {
      setCameraError('Erreur pendant l’enregistrement vidéo.')
      setIsCameraRecording(false)
    }

    recorder.onstop = () => {
      const cancelled = cameraCancelRef.current
      const blobType = recorder.mimeType || cameraChunksRef.current?.[0]?.type || 'video/webm'
      const extension = blobType.includes('mp4') ? 'mp4' : 'webm'

      if (!cancelled && cameraChunksRef.current.length) {
        const blob = new Blob(cameraChunksRef.current, { type: blobType })
        if (blob.size) {
          const videoFile = new File([blob], `video-${Date.now()}.${extension}`, { type: blobType })
          setFile(videoFile)
        }
      }

      cameraRecorderRef.current = null
      cameraChunksRef.current = []
      cameraCancelRef.current = false
      setIsCameraRecording(false)
      setCameraError('')
      setCameraModal((prev) => ({ ...prev, open: false }))
      stopCameraStream()
    }

    cameraRecorderRef.current = recorder
    recorder.start()
    setIsCameraRecording(true)
    setShowCameraOptions(false)
  }

  const removeSelectedFile = () => {
    setFile(null)
    setFilePreviewType('')
    setSendError('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const removeVoiceDraft = () => {
    setVoiceBlob(null)
    setVoiceDurationSec(0)
    setVoiceError('')
    setSendError('')
  }

  const deleteMessage = async (message) => {
    if (message.senderId !== currentUser.uid) return
    const created = toMillis(message.createdAt)
    if (!created || Date.now() - created > 30 * 60 * 1000) return
    await deleteDoc(doc(db, 'chats', selectedChatId, 'messages', message.id)).catch(() => {})
  }

  const upsertFriendship = async (targetUid, payload) => {
    const friendshipRef = doc(db, 'friendships', getChatId(currentUser.uid, targetUid))
    await setDoc(
      friendshipRef,
      {
        members: [currentUser.uid, targetUid].sort(),
        updatedAt: serverTimestamp(),
        ...payload,
      },
      { merge: true },
    )
  }

  const sendInvite = async (targetUid) => {
    await upsertFriendship(targetUid, {
      status: 'pending',
      requesterId: currentUser.uid,
      blockedBy: null,
      createdAt: serverTimestamp(),
    })
  }

  const acceptInvite = async (targetUid) => {
    await upsertFriendship(targetUid, {
      status: 'accepted',
      blockedBy: null,
      acceptedAt: serverTimestamp(),
    })
  }

  const refuseInvite = async (targetUid) => {
    await upsertFriendship(targetUid, {
      status: 'rejected',
      blockedBy: null,
      rejectedAt: serverTimestamp(),
    })
  }

  const blockUser = async (targetUid) => {
    await upsertFriendship(targetUid, {
      status: 'blocked',
      blockedBy: currentUser.uid,
      blockedAt: serverTimestamp(),
    })
  }

  const unblockUser = async (targetUid) => {
    await upsertFriendship(targetUid, {
      status: 'accepted',
      blockedBy: null,
      unblockedAt: serverTimestamp(),
    })
  }

  const createStatus = async () => {
    if (busy) return
    const cleanText = statusForm.text.trim()
    const cleanCaption = statusForm.caption.trim()

    if (statusForm.type === 'text' && !cleanText) return
    if ((statusForm.type === 'photo' || statusForm.type === 'video') && !statusForm.file) return

    setBusy(true)
    try {
      let mediaUrl = ''
      let mediaType = ''
      if (statusForm.file) {
        const p = `statuses/${currentUser.uid}/${Date.now()}-${statusForm.file.name}`
        const statusRef = ref(storage, p)
        await uploadBytes(statusRef, statusForm.file)
        mediaUrl = await getDownloadURL(statusRef)
        mediaType = statusForm.file.type || 'application/octet-stream'
      }

      await addDoc(collection(db, 'statuses'), {
        userId: currentUser.uid,
        userName: `${profile?.firstName || ''} ${profile?.lastName || ''}`.trim() || 'Utilisateur',
        userPhoto: profile?.photoURL || '',
        type: statusForm.type,
        text: cleanText,
        caption: cleanCaption,
        textBgColor: statusForm.textBgColor || '#1f3f82',
        mediaUrl,
        mediaType,
        createdAt: serverTimestamp(),
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      })

      setStatusForm({
        type: 'text',
        text: '',
        caption: '',
        file: null,
        textBgColor: '#1f3f82',
      })
      setShowStatusComposer(false)
    } catch (err) {
      console.error(err)
    } finally {
      setBusy(false)
    }
  }

  const removeSelectedStatusFile = () => {
    setStatusForm((prev) => ({ ...prev, file: null }))
  }

  const deleteStatus = async (statusId) => {
    if (!statusId) return
    await deleteDoc(doc(db, 'statuses', statusId)).catch(() => {})
  }

  const saveProfile = async () => {
    setBusy(true)
    try {
      let photoURL = profile?.photoURL || ''
      if (editProfileForm.photoFile) {
        const p = `profiles/${currentUser.uid}/${Date.now()}-${editProfileForm.photoFile.name}`
        const profileRef = ref(storage, p)
        await uploadBytes(profileRef, editProfileForm.photoFile)
        photoURL = await getDownloadURL(profileRef)
      }

      await updateDoc(doc(db, 'users', currentUser.uid), {
        firstName: editProfileForm.firstName.trim(),
        lastName: editProfileForm.lastName.trim(),
        description: editProfileForm.description.trim(),
        photoURL,
        updatedAt: serverTimestamp(),
      })

      await updateProfile(currentUser, {
        displayName: `${editProfileForm.firstName.trim()} ${editProfileForm.lastName.trim()}`,
        photoURL,
      }).catch(() => {})

      setShowEditProfile(false)
    } catch (err) {
      console.error(err)
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    await updateDoc(doc(db, 'users', currentUser.uid), {
      online: false,
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {})
    await signOut(auth)
  }

  const removeFriend = async (targetUid) => {
    await deleteDoc(doc(db, 'friendships', getChatId(currentUser.uid, targetUid))).catch(() => {})
    if (selectedUserId === targetUid) {
      setSelectedUserId('')
      setShowMobileChat(false)
    }
  }

  const openChatForUser = (uid) => {
    setSelectedUserId(uid)
    if (isMobile) {
      setActiveTab('chats')
      setShowMobileChat(true)
    }
  }

  const openStatusViewer = (userId) => {
    setStatusViewer({ open: true, userId, index: 0 })
  }

  const closeStatusViewer = () => {
    setStatusViewer({ open: false, userId: '', index: 0 })
  }

  const nextStatus = () => {
    if (!activeStatusGroup) return
    setStatusViewer((prev) => ({
      ...prev,
      index: Math.min(prev.index + 1, activeStatusGroup.items.length - 1),
    }))
  }

  const prevStatus = () => {
    setStatusViewer((prev) => ({
      ...prev,
      index: Math.max(prev.index - 1, 0),
    }))
  }

  return (
    <div className={`chat-layout ${isMobile ? 'is-mobile' : ''} ${isMobile && showMobileChat ? 'mobile-chat-open' : ''}`}>
      <aside className="sidebar">
        <div className="sidebar-header">
          <div>
            <h2 className="app-brand">
              <span className="app-brand-main">Mory</span>
              <span className="app-brand-tag">by Mory</span>
            </h2>
            <p>
              {profile?.firstName || 'Utilisateur'} {profile?.lastName || ''}
            </p>
          </div>
          <button className="secondary-btn" onClick={logout} type="button">
            Se déconnecter
          </button>
        </div>

        <div className="sidebar-tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'chats' ? 'active' : ''}`}
            onClick={() => setActiveTab('chats')}
          >
            Messages
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'users' ? 'active' : ''}`}
            onClick={() => setActiveTab('users')}
          >
            Utilisateurs
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'status' ? 'active' : ''}`}
            onClick={() => setActiveTab('status')}
          >
            Statuts
          </button>
        </div>

        {activeTab === 'chats' ? (
          <div className="user-list">
            {acceptedUsersSorted.map((item) => {
              const active = item.uid === selectedUserId
              const meta = getChatMeta(item.uid)
              const unreadCount = Number(meta?.unreadCounts?.[currentUser.uid] || 0)
              const preview = meta?.lastMessage || 'Aucun message'

              return (
                <button
                  type="button"
                  key={item.uid}
                  className={`user-item ${active ? 'active' : ''}`}
                  onClick={() => openChatForUser(item.uid)}
                >
                  <div className="user-item-top">
                    <span className="avatar">
                      {item.photoURL ? <img src={item.photoURL} alt="photo de profil" /> : getInitials(item)}
                    </span>
                    <div className="user-main">
                      <strong>
                        {item.firstName || 'Utilisateur'} {item.lastName || ''}
                      </strong>
                      <small className="preview-text" title={preview}>
                        {preview}
                      </small>
                    </div>
                    <div className="user-meta-right">
                      <small className="message-time">{formatTime(meta?.lastMessageAt)}</small>
                      {unreadCount > 0 ? <span className="unread-badge">{unreadCount}</span> : null}
                      <span className={`status-dot ${item.online ? 'online' : 'offline'}`} />
                    </div>
                  </div>
                </button>
              )
            })}

            {acceptedUsersSorted.length === 0 ? <small className="empty-list">Aucun ami accepté pour discuter.</small> : null}
          </div>
        ) : activeTab === 'users' ? (
          <UsersDirectory
            users={usersSorted}
            getFriendship={getFriendship}
            onSelectUser={(user) => {
              setDirectoryProfileUser(user)
            }}
          />
        ) : (
          <div className="status-section">
            <div className="status-topbar">
              <h5>Statuts</h5>
              <button
                className="status-add-btn"
                type="button"
                onClick={() => setShowStatusComposer(true)}
                title="Ajouter un statut"
                aria-label="Ajouter un statut"
              >
                <AddRoundedIcon fontSize="inherit" />
              </button>
            </div>

            <div className="status-my-card-wrap">
              <h5>Mon statut</h5>
              {myStatusGroup ? (
                <article
                  className="status-item status-card-rect my-status-card"
                  onClick={() => openStatusViewer(currentUser.uid)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openStatusViewer(currentUser.uid)
                    }
                  }}
                >
                  <div className="status-card-media">
                    {myStatusGroup.latest.type === 'photo' && myStatusGroup.latest.mediaUrl ? (
                      <img src={myStatusGroup.latest.mediaUrl} alt="mon status" />
                    ) : null}
                    {myStatusGroup.latest.type === 'video' && myStatusGroup.latest.mediaUrl ? (
                      <video src={myStatusGroup.latest.mediaUrl} muted preload="metadata" />
                    ) : null}
                    {myStatusGroup.latest.type === 'text' ? (
                      <div
                        className="status-text-preview"
                        style={{ background: myStatusGroup.latest.textBgColor || '#1f3f82' }}
                      >
                        <p>{myStatusGroup.latest.text || 'Statut texte'}</p>
                      </div>
                    ) : null}
                  </div>
                  <div className="status-head">
                    <span className="avatar ring">
                      {profile?.photoURL ? <img src={profile.photoURL} alt="moi" /> : getInitials(profile)}
                    </span>
                    <div>
                      <strong>Vous</strong>
                      <small>{myStatusGroup.items.length} statut(s)</small>
                    </div>
                  </div>
                </article>
              ) : (
                <button className="status-empty-my-card" type="button" onClick={() => setShowStatusComposer(true)}>
                  <strong>Aucun statut</strong>
                  <small>Appuie sur + pour publier</small>
                </button>
              )}
            </div>

            <div className="status-list status-cards-list">
              <h5>Statuts des amis</h5>
              {friendsStatusGroups.map((group) => {
                const latest = group.latest
                return (
                  <article
                    className="status-item status-card-rect"
                    key={group.userId}
                    onClick={() => openStatusViewer(group.userId)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        openStatusViewer(group.userId)
                      }
                    }}
                  >
                    <div className="status-card-media">
                      {latest.type === 'photo' && latest.mediaUrl ? <img src={latest.mediaUrl} alt="statut" /> : null}
                      {latest.type === 'video' && latest.mediaUrl ? <video src={latest.mediaUrl} muted preload="metadata" /> : null}
                      {latest.type === 'text' ? (
                        <div className="status-text-preview" style={{ background: latest.textBgColor || '#1f3f82' }}>
                          <p>{latest.text || 'Statut texte'}</p>
                        </div>
                      ) : null}
                      {latest.type !== 'photo' && latest.type !== 'video' && latest.type !== 'text' ? (
                        <div className="status-text-preview">
                          <p>{latest.text || 'Statut'}</p>
                        </div>
                      ) : null}
                    </div>

                    <div className="status-head">
                      <span className="avatar ring">
                        {latest.userPhoto ? <img src={latest.userPhoto} alt="statut" /> : latest.userName?.slice(0, 1)}
                      </span>
                      <div>
                        <strong>{latest.userName}</strong>
                        <small>{group.items.length} statut(s)</small>
                      </div>
                    </div>
                  </article>
                )
              })}
              {friendsStatusGroups.length === 0 ? <small className="empty-list">Aucun statut d'ami pour le moment.</small> : null}
            </div>
          </div>
        )}

        <button className="profile-fab" type="button" onClick={() => setShowMyProfile(true)}>
          <span className="avatar">
            {profile?.photoURL ? <img src={profile.photoURL} alt="Moi" /> : getInitials(profile)}
          </span>
          <span className="profile-fab-label">
            {`${profile?.firstName || ''} ${profile?.lastName || ''}`.trim() || 'Utilisateur'}
          </span>
        </button>
      </aside>

      <section className="chat-panel">
        {!selectedUser ? (
          <div className="empty-chat">Sélectionnez un utilisateur pour démarrer une conversation privée.</div>
        ) : (
          <>
            <header className="chat-header clickable" onClick={() => setShowUserProfile(true)}>
              {isMobile ? (
                <button
                  className="chat-back-btn"
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    setShowMobileChat(false)
                  }}
                >
                  ← Retour
                </button>
              ) : null}
              <div>
                <h3>
                  {selectedUser.firstName || 'Utilisateur'} {selectedUser.lastName || ''}
                </h3>
                <p>
                  {selectedUser.online
                    ? 'En ligne'
                    : `Dernière connexion: ${formatDateTime(selectedUser.lastSeenAt) || '—'}`}
                </p>
                <small>{selectedUser.description || 'Aucune description'}</small>
              </div>
            </header>

            <div className="friend-actions">
              {selectedFriendship?.status === 'accepted' ? (
                <span className="friend-badge pending-label status-friend">Ami</span>
              ) : (
                <small>Amitié requise</small>
              )}
            </div>

            {!canChat ? (
              <div className="blocked-note">
                {isBlockedConversation
                  ? 'Vous êtes bloqué par cet utilisateur.'
                  : 'La messagerie est disponible uniquement entre amis acceptés.'}
              </div>
            ) : null}

            <div className="messages-area">
              {messages.map((message) => {
                const mine = message.senderId === currentUser.uid
                const read = Boolean(message.readAt)
                const delivered = Boolean(message.deliveredAt)
                const canDelete =
                  mine &&
                  toMillis(message.createdAt) > 0 &&
                  Date.now() - toMillis(message.createdAt) <= 30 * 60 * 1000

                return (
                  <div key={message.id} className={`message-row ${mine ? 'mine' : 'theirs'}`}>
                    <div className="message-bubble">
                      {message.text ? <p>{message.text}</p> : null}

                      {message.fileUrl ? (
                        <div className="file-wrap">
                          {message.fileType?.startsWith('image/') ? (
                            <img src={message.fileUrl} alt={message.fileName || 'file'} className="message-image" />
                          ) : message.fileType?.startsWith('video/') ? (
                            <video className="message-video" controls src={message.fileUrl} preload="metadata" />
                          ) : (
                            <a href={message.fileUrl} target="_blank" rel="noreferrer">
                              {message.fileName || 'Télécharger le fichier'}
                            </a>
                          )}
                        </div>
                      ) : null}

                      {message.audioUrl ? (
                        <div className="audio-wrap">
                          <audio controls src={message.audioUrl} preload="metadata" />
                        </div>
                      ) : null}

                      <div className="message-meta">
                        <span>{formatDateTime(message.createdAt)}</span>
                        {canDelete ? (
                          <button className="delete-link" type="button" onClick={() => deleteMessage(message)}>
                            Supprimer
                          </button>
                        ) : null}
                        {mine ? (
                          <span className={`ticks ${read ? 'read' : ''}`}>{delivered ? '✓✓' : '✓'}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                )
              })}
              <div ref={messagesBottomRef} />
            </div>

            <div className="composer">
              <textarea
                ref={messageInputRef}
                placeholder="Écrire un message..."
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    sendMessage()
                  }
                }}
                rows={1}
              />

              <label className="icon-btn" htmlFor="fileInput" title="Envoyer image/fichier">
                <ImageRoundedIcon fontSize="inherit" />
              </label>
              <input
                id="fileInput"
                type="file"
                accept="image/*,video/*,.pdf,.doc,.docx"
                onChange={onSelectFile}
                ref={fileInputRef}
                hidden
              />

              <div className="camera-menu-wrap" ref={cameraMenuRef}>
                <button
                  className="icon-btn"
                  type="button"
                  title="Utiliser la caméra"
                  onClick={() => setShowCameraOptions((prev) => !prev)}
                  disabled={busy || !canChat || isPreparingVoice}
                >
                  <CameraAltRoundedIcon fontSize="inherit" />
                </button>

                {showCameraOptions ? (
                  <div className="camera-options">
                    <button type="button" onClick={() => openCameraCapture('photo')}>
                      <CameraAltRoundedIcon fontSize="inherit" /> Photo
                    </button>
                    <button type="button" onClick={() => openCameraCapture('video')}>
                      <VideocamRoundedIcon fontSize="inherit" /> Vidéo
                    </button>
                  </div>
                ) : null}
              </div>

              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={onSelectFile}
                ref={photoCaptureInputRef}
                hidden
              />

              <input
                type="file"
                accept="video/*"
                capture="environment"
                onChange={onSelectFile}
                ref={videoCaptureInputRef}
                hidden
              />

              <button
                className={`icon-btn ${isRecording ? 'recording' : ''}`}
                type="button"
                title={isRecording ? 'Stop enregistrement' : 'Enregistrer vocal'}
                onClick={isRecording ? stopVoiceRecording : startVoiceRecording}
                disabled={busy || !canChat || isPreparingVoice}
              >
                {isRecording ? <StopCircleRoundedIcon fontSize="inherit" /> : <MicRoundedIcon fontSize="inherit" />}
              </button>

              <button
                className="primary-btn modern-btn send-btn"
                type="button"
                aria-label="Envoyer"
                title="Envoyer"
                onClick={sendMessage}
                disabled={busy || !canChat || isRecording || isPreparingVoice}
              >
                <ArrowUpwardRoundedIcon fontSize="inherit" />
              </button>
            </div>
            {file ? (
              <div className="draft-card">
                {filePreviewUrl && filePreviewType === 'image' ? <img className="draft-image" src={filePreviewUrl} alt="aperçu" /> : null}
                {filePreviewUrl && filePreviewType === 'video' ? (
                  <video className="draft-video" controls src={filePreviewUrl} preload="metadata" />
                ) : null}
                <div className="draft-body">
                  <strong>{file.name}</strong>
                  <small>{Math.ceil(file.size / 1024)} KB</small>
                </div>
                <button className="mini-btn danger" type="button" onClick={removeSelectedFile}>
                  Supprimer
                </button>
              </div>
            ) : null}

            {voiceBlob ? (
              <div className="draft-card voice-draft-card">
                <div className="draft-body">
                  <strong>🎤 Message vocal</strong>
                  <small>Durée: {formatAudioDuration(voiceDurationSec)}</small>
                </div>
                {voicePreviewUrl ? <audio controls src={voicePreviewUrl} preload="metadata" /> : null}
                <button className="mini-btn danger" type="button" onClick={removeVoiceDraft}>
                  Supprimer
                </button>
              </div>
            ) : null}

            {isRecording ? <small className="attached-file">🎙️ Enregistrement en cours...</small> : null}
            {isPreparingVoice ? <small className="attached-file">⏳ Préparation du vocal...</small> : null}
            {voiceError ? <small className="attached-file error-text">{voiceError}</small> : null}
            {sendError ? <small className="attached-file error-text">{sendError}</small> : null}
          </>
        )}
      </section>

      {showUserProfile && selectedUser ? (
        <div className="modal-backdrop" onClick={() => setShowUserProfile(false)}>
          <div className="modal-card profile-view-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h3>
                <PersonRoundedIcon fontSize="inherit" /> Profil utilisateur
              </h3>
              <button className="icon-close-btn" type="button" onClick={() => setShowUserProfile(false)}>
                <CloseRoundedIcon fontSize="inherit" />
              </button>
            </div>

            <div className="profile-top">
              <span className="avatar big profile-ring">
                {selectedUser.photoURL ? (
                  <img src={selectedUser.photoURL} alt="profil" />
                ) : (
                  getInitials(selectedUser)
                )}
              </span>
              <div className="profile-content">
                <strong className="profile-name">
                  {selectedUser.firstName} {selectedUser.lastName}
                </strong>
                <p className="profile-desc">{selectedUser.description || 'Aucune description'}</p>
                <div className="profile-tags">
                  <span className="profile-chip">{selectedUser.online ? 'En ligne' : 'Hors ligne'}</span>
                  <span className="profile-chip">{selectedUser.email || 'Sans email'}</span>
                </div>
              </div>
            </div>

            <div className="dialog-actions-row">
              {selectedFriendship?.status === 'accepted' ? (
                <>
                  <span className="friend-badge pending-label status-friend">Ami</span>
                  <button
                    className="secondary-btn modern-btn delete-friend-btn"
                    type="button"
                    onClick={() => {
                      removeFriend(selectedUser.uid)
                      setShowUserProfile(false)
                    }}
                  >
                    Supprimer
                  </button>
                </>
              ) : null}

              <button className="secondary-btn modern-btn" type="button" onClick={() => setShowUserProfile(false)}>
                Fermer
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showMyProfile ? (
        <div className="modal-backdrop" onClick={() => setShowMyProfile(false)}>
          <div className="modal-card my-profile-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h3>
                <PersonRoundedIcon fontSize="inherit" /> Mon profile
              </h3>
              <button className="icon-close-btn" type="button" onClick={() => setShowMyProfile(false)}>
                <CloseRoundedIcon fontSize="inherit" />
              </button>
            </div>

            <div className="profile-top">
              <span className="avatar big profile-ring">
                {profile?.photoURL ? <img src={profile.photoURL} alt="Moi" /> : getInitials(profile)}
              </span>
              <div className="profile-content">
                <strong className="profile-name">
                  {profile?.firstName || 'Utilisateur'} {profile?.lastName || ''}
                </strong>
                <p className="profile-desc">{profile?.description || 'Aucune description'}</p>
              </div>
            </div>

            <div className="profile-info-grid">
              <div>
                <small>Nom complet</small>
                <strong>
                  {profile?.firstName || 'Utilisateur'} {profile?.lastName || ''}
                </strong>
              </div>
              <div>
                <small>Âge</small>
                <strong>{profile?.age ?? '—'}</strong>
              </div>
              <div className="full">
                <small>Description</small>
                <strong>{profile?.description || 'Aucune description'}</strong>
              </div>
            </div>

            <button
              className="primary-btn modern-btn save-profile-btn"
              type="button"
              onClick={() => {
                setShowMyProfile(false)
                setShowEditProfile(true)
              }}
            >
              <EditRoundedIcon fontSize="inherit" /> Modifier
            </button>
          </div>
        </div>
      ) : null}

      {directoryProfileUser ? (
        <div className="modal-backdrop" onClick={() => setDirectoryProfileUser(null)}>
          <div className="modal-card directory-profile-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h3>
                <PersonRoundedIcon fontSize="inherit" /> Profil utilisateur
              </h3>
              <button className="icon-close-btn" type="button" onClick={() => setDirectoryProfileUser(null)}>
                <CloseRoundedIcon fontSize="inherit" />
              </button>
            </div>

            <div className="profile-top">
              <span className="avatar big profile-ring">
                {directoryProfileUser.photoURL ? (
                  <img src={directoryProfileUser.photoURL} alt="profil" />
                ) : (
                  getInitials(directoryProfileUser)
                )}
              </span>
              <div className="profile-content">
                <strong className="profile-name">
                  {directoryProfileUser.firstName || 'Utilisateur'} {directoryProfileUser.lastName || ''}
                </strong>
                <p className="profile-desc">{directoryProfileUser.description || 'Aucune description'}</p>
              </div>
            </div>

            <div className="profile-info-grid">
              <div>
                <small>Nom complet</small>
                <strong>
                  {directoryProfileUser.firstName || 'Utilisateur'} {directoryProfileUser.lastName || ''}
                </strong>
              </div>
              <div>
                <small>Âge</small>
                <strong>{directoryProfileUser.age ?? '—'}</strong>
              </div>
              <div className="full">
                <small>Description</small>
                <strong>{directoryProfileUser.description || 'Aucune description'}</strong>
              </div>
            </div>

            {(() => {
              const relation = getFriendship(directoryProfileUser.uid)
              if (!relation) {
                return (
                  <div className="dialog-actions-row">
                    <button
                      className="primary-btn modern-btn save-profile-btn"
                      type="button"
                      onClick={async () => {
                        await sendInvite(directoryProfileUser.uid)
                      }}
                    >
                      Ajouter
                    </button>
                  </div>
                )
              }

              if (relation.status === 'pending') {
                const isRequester = relation.requesterId === currentUser.uid
                return (
                  <div className="dialog-actions-row">
                    <span className="friend-badge pending-label status-pending">En attente</span>
                    {isRequester ? (
                      <button
                        className="secondary-btn modern-btn cancel-btn"
                        type="button"
                        onClick={async () => {
                          await deleteDoc(doc(db, 'friendships', getChatId(currentUser.uid, directoryProfileUser.uid))).catch(() => {})
                          setDirectoryProfileUser(null)
                        }}
                      >
                        Annuler
                      </button>
                    ) : (
                      <>
                        <button
                          className="primary-btn modern-btn save-profile-btn"
                          type="button"
                          onClick={async () => {
                            await acceptInvite(directoryProfileUser.uid)
                          }}
                        >
                          Accepter
                        </button>
                        <button
                          className="secondary-btn modern-btn cancel-btn"
                          type="button"
                          onClick={async () => {
                            await refuseInvite(directoryProfileUser.uid)
                            setDirectoryProfileUser(null)
                          }}
                        >
                          Refuser
                        </button>
                      </>
                    )}
                  </div>
                )
              }

              if (relation.status === 'accepted') {
                return (
                  <div className="dialog-actions-row">
                    <span className="friend-badge pending-label status-friend">Ami</span>
                    <button
                      className="secondary-btn modern-btn cancel-btn"
                      type="button"
                      onClick={async () => {
                        await deleteDoc(doc(db, 'friendships', getChatId(currentUser.uid, directoryProfileUser.uid))).catch(() => {})
                        setDirectoryProfileUser(null)
                      }}
                    >
                      Supprimer
                    </button>
                  </div>
                )
              }

              return (
                <div className="dialog-actions-row">
                  <button className="secondary-btn modern-btn" type="button">{relation.status}</button>
                  <button className="secondary-btn modern-btn cancel-btn" type="button" onClick={() => setDirectoryProfileUser(null)}>
                    Annuler
                  </button>
                </div>
              )
            })()}
          </div>
        </div>
      ) : null}

      {showEditProfile ? (
        <div className="modal-backdrop" onClick={() => setShowEditProfile(false)}>
          <div className="modal-card profile-edit-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h3>
                <EditRoundedIcon fontSize="inherit" /> Modifier mon profil
              </h3>
              <button className="icon-close-btn" type="button" onClick={() => setShowEditProfile(false)}>
                <CloseRoundedIcon fontSize="inherit" />
              </button>
            </div>

            <div className="profile-photo-edit">
              <span className="avatar big profile-ring">
                {profile?.photoURL ? <img src={profile.photoURL} alt="Moi" /> : getInitials(profile)}
              </span>
              <label className="photo-picker-btn" htmlFor="profilePhotoInput">
                <CameraAltRoundedIcon fontSize="inherit" /> Photo
              </label>
              <input
                id="profilePhotoInput"
                type="file"
                accept="image/*"
                onChange={(event) =>
                  setEditProfileForm((prev) => ({ ...prev, photoFile: event.target.files?.[0] || null }))
                }
                hidden
              />
              {editProfileForm.photoFile ? <small>{editProfileForm.photoFile.name}</small> : null}
            </div>

            <input
              value={editProfileForm.firstName}
              onChange={(event) => setEditProfileForm((prev) => ({ ...prev, firstName: event.target.value }))}
              placeholder="Prénom"
            />
            <input
              value={editProfileForm.lastName}
              onChange={(event) => setEditProfileForm((prev) => ({ ...prev, lastName: event.target.value }))}
              placeholder="Nom"
            />
            <textarea
              rows={3}
              value={editProfileForm.description}
              onChange={(event) => setEditProfileForm((prev) => ({ ...prev, description: event.target.value }))}
              placeholder="Description"
            />

            <button className="primary-btn modern-btn save-profile-btn" type="button" onClick={saveProfile}>
              <SaveRoundedIcon fontSize="inherit" /> Enregistrer
            </button>
          </div>
        </div>
      ) : null}

      {showStatusComposer ? (
        <div className="modal-backdrop" onClick={() => setShowStatusComposer(false)}>
          <div className="modal-card status-create-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h3>
                <AddRoundedIcon fontSize="inherit" /> Nouveau statut
              </h3>
              <button className="icon-close-btn" type="button" onClick={() => setShowStatusComposer(false)}>
                <CloseRoundedIcon fontSize="inherit" />
              </button>
            </div>

            <div className="status-composer">
              <div className="status-type-picker">
                <button
                  type="button"
                  className={`status-type-btn ${statusForm.type === 'text' ? 'active' : ''}`}
                  onClick={() =>
                    setStatusForm((prev) => ({
                      ...prev,
                      type: 'text',
                      file: null,
                      text: '',
                      caption: '',
                    }))
                  }
                  title="Texte"
                >
                  <TextFieldsRoundedIcon fontSize="inherit" />
                  <span>Écris</span>
                </button>

                <button
                  type="button"
                  className={`status-type-btn ${statusForm.type === 'photo' ? 'active' : ''}`}
                  onClick={() =>
                    setStatusForm((prev) => ({
                      ...prev,
                      type: 'photo',
                      file: null,
                      text: '',
                      caption: '',
                    }))
                  }
                  title="Photo"
                >
                  <CameraAltRoundedIcon fontSize="inherit" />
                  <span>Photo</span>
                </button>

                <button
                  type="button"
                  className={`status-type-btn ${statusForm.type === 'video' ? 'active' : ''}`}
                  onClick={() =>
                    setStatusForm((prev) => ({
                      ...prev,
                      type: 'video',
                      file: null,
                      text: '',
                      caption: '',
                    }))
                  }
                  title="Vidéo"
                >
                  <VideocamRoundedIcon fontSize="inherit" />
                  <span>Vidéo</span>
                </button>
              </div>

              {statusForm.type === 'text' ? (
                <>
                  <textarea
                    rows={3}
                    placeholder="Écrivez votre statut"
                    value={statusForm.text}
                    onChange={(event) => setStatusForm((prev) => ({ ...prev, text: event.target.value }))}
                  />
                  <label className="status-color-row">
                    <span>Couleur de fond</span>
                    <input
                      type="color"
                      value={statusForm.textBgColor}
                      onChange={(event) =>
                        setStatusForm((prev) => ({ ...prev, textBgColor: event.target.value }))
                      }
                    />
                  </label>
                </>
              ) : null}

              {statusForm.type === 'photo' ? (
                <>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(event) => setStatusForm((prev) => ({ ...prev, file: event.target.files?.[0] || null }))}
                  />
                  <input
                    type="text"
                    placeholder="Texte en bas (optionnel)"
                    value={statusForm.caption}
                    onChange={(event) => setStatusForm((prev) => ({ ...prev, caption: event.target.value }))}
                  />
                </>
              ) : null}

              {statusForm.type === 'video' ? (
                <>
                  <input
                    type="file"
                    accept="video/*"
                    onChange={(event) => setStatusForm((prev) => ({ ...prev, file: event.target.files?.[0] || null }))}
                  />
                  <input
                    type="text"
                    placeholder="Texte en bas (optionnel)"
                    value={statusForm.caption}
                    onChange={(event) => setStatusForm((prev) => ({ ...prev, caption: event.target.value }))}
                  />
                </>
              ) : null}

              {(statusForm.type === 'photo' || statusForm.type === 'video') && statusFilePreviewUrl ? (
                <div className="status-draft-card">
                  {statusFilePreviewType === 'image' ? (
                    <img className="status-draft-image" src={statusFilePreviewUrl} alt="aperçu status" />
                  ) : (
                    <video className="status-draft-video" src={statusFilePreviewUrl} controls preload="metadata" />
                  )}
                  <div className="status-draft-meta">
                    <strong>{statusForm.file?.name || 'Fichier sélectionné'}</strong>
                    <small>Aperçu avant publication</small>
                  </div>
                  <button className="mini-btn danger" type="button" onClick={removeSelectedStatusFile}>
                    Supprimer
                  </button>
                </div>
              ) : null}

              <button className="primary-btn" type="button" onClick={createStatus}>
                Publier
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {cameraModal.open ? (
        <div className="modal-backdrop" onClick={closeCameraModal}>
          <div className="modal-card camera-capture-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h3>{cameraModal.mode === 'photo' ? 'Prise de photo' : 'Capture vidéo'}</h3>
              <button className="icon-close-btn" type="button" onClick={closeCameraModal}>
                <CloseRoundedIcon fontSize="inherit" />
              </button>
            </div>

            <video className="camera-preview" ref={cameraVideoRef} autoPlay playsInline muted />

            <div className="dialog-actions-row">
              {cameraModal.mode === 'photo' ? (
                <button className="primary-btn" type="button" onClick={capturePhotoFromCamera}>
                  Capturer
                </button>
              ) : (
                <button
                  className={`primary-btn ${isCameraRecording ? 'cancel-btn' : ''}`}
                  type="button"
                  onClick={toggleVideoRecording}
                >
                  {isCameraRecording ? 'Arrêter' : 'Démarrer'}
                </button>
              )}
            </div>

            {cameraError ? <small className="error-text">{cameraError}</small> : null}
          </div>
        </div>
      ) : null}

      {statusViewer.open && activeStatusGroup && viewedStatus ? (
        <div className="modal-backdrop status-fullscreen-backdrop" onClick={closeStatusViewer}>
          <div className="modal-card status-viewer-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h3>
                {activeStatusGroup.latest?.userName || 'Statut'} • {statusViewer.index + 1}/{activeStatusGroup.items.length}
              </h3>
              <button className="icon-close-btn" type="button" onClick={closeStatusViewer}>
                <CloseRoundedIcon fontSize="inherit" />
              </button>
            </div>

            <div className="status-viewer-body">
              {viewedStatus.type === 'text' ? (
                <div className="status-viewer-text" style={{ background: viewedStatus.textBgColor || '#1f3f82' }}>
                  <p>{viewedStatus.text || 'Statut texte'}</p>
                </div>
              ) : null}

              {viewedStatus.type === 'photo' && viewedStatus.mediaUrl ? (
                <img className="status-viewer-media" src={viewedStatus.mediaUrl} alt="statut" />
              ) : null}

              {viewedStatus.type === 'video' && viewedStatus.mediaUrl ? (
                <video className="status-viewer-media" src={viewedStatus.mediaUrl} controls autoPlay />
              ) : null}

              {viewedStatus.type === 'youtube' && viewedStatus.youtubeUrl ? (
                <a href={viewedStatus.youtubeUrl} target="_blank" rel="noreferrer">
                  {viewedStatus.youtubeUrl}
                </a>
              ) : null}

              {viewedStatus.caption ? <p className="status-viewer-caption">{viewedStatus.caption}</p> : null}
              <small>{formatDateTime(viewedStatus.createdAt)}</small>
            </div>

            <div className="dialog-actions-row">
              {viewedStatus.userId === currentUser.uid ? (
                <button
                  className="secondary-btn cancel-btn"
                  type="button"
                  onClick={() => deleteStatus(viewedStatus.id)}
                >
                  Supprimer mon statut
                </button>
              ) : null}
              <button
                className="secondary-btn"
                type="button"
                onClick={prevStatus}
                disabled={statusViewer.index <= 0}
              >
                Précédent
              </button>
              <button
                className="primary-btn"
                type="button"
                onClick={nextStatus}
                disabled={statusViewer.index >= activeStatusGroup.items.length - 1}
              >
                Suivant
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function UsersDirectory({
  users,
  getFriendship,
  onSelectUser,
}) {
  return (
    <div className="user-list users-directory">
      {users.map((item) => {
        const relation = getFriendship(item.uid)
        const statusLabel =
          relation?.status === 'accepted'
            ? 'Ami'
            : relation?.status === 'pending'
              ? 'Att.'
              : relation?.status === 'rejected'
                ? 'Refusé'
                : relation?.status === 'blocked'
                  ? 'Bloqué'
                  : ''

        return (
          <div key={item.uid} className="directory-item">
            <button type="button" className="directory-main" onClick={() => onSelectUser(item)}>
              <span className="avatar">
                {item.photoURL ? <img src={item.photoURL} alt="photo de profil" /> : getInitials(item)}
              </span>
              <strong className="directory-name">
                {item.firstName || 'Utilisateur'} {item.lastName || ''}
              </strong>
            </button>

            <div className="directory-actions">{statusLabel ? <small className="friend-badge friend-ok">{statusLabel}</small> : null}</div>
          </div>
        )
      })}
    </div>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  )
}

export default App
