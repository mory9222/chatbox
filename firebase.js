import { initializeApp } from 'firebase/app'
import { getAuth, GoogleAuthProvider } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'

const firebaseConfig = {
  apiKey: 'AIzaSyDi-5NReRlWPE5nIeXUqKmK_d5pp6dC1Cg',
  authDomain: 'chatboxapp-d9038.firebaseapp.com',
  projectId: 'chatboxapp-d9038',
  storageBucket: 'chatboxapp-d9038.firebasestorage.app',
  messagingSenderId: '929075014804',
  appId: '1:929075014804:web:cd7fc5e52329399b6f1881',
  measurementId: 'G-E5KQ42YRS2',
}

const app = initializeApp(firebaseConfig)

export const auth = getAuth(app)
export const db = getFirestore(app)
export const storage = getStorage(app, 'gs://chatboxapp-d9038.firebasestorage.app')
export const googleProvider = new GoogleAuthProvider()

export default app