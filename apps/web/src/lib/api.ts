import axios, { type InternalAxiosRequestConfig } from "axios";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000/api/v1";

export const api = axios.create({ baseURL: API_BASE });

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = localStorage.getItem("access");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});


export type User = {
  id: number; username: string; email: string;
  first_name?: string; last_name?: string; date_joined: string;
};

export type Document = {
  id: number;
  title: string;
  file: string;       // URL (since serializer returns absolute)
  file_url: string;   // same as file (kept for clarity)
  mime: string;
  size_bytes: number;
  page_count: number;
  owner: string;
  created_at: string;
  updated_at: string;
};

export type Annotation = {
  id: string;
  document: number;
  document_title: string;
  user: string;
  type: 'highlight' | 'note' | 'draw' | 'append';
  page_index: number;
  text: string;
  note?: string;
  position: {
    x: number;
    y: number;
    width: number;
    height: number;
    pageWidth: number;
    pageHeight: number;
  };
  drawing_path?: { x: number; y: number }[];
  color?: string;
  created_at: string;
  updated_at: string;
};

export async function login(username: string, password: string) {
  const r = await api.post<{access:string; refresh:string}>("/accounts/token/", { username, password });
  localStorage.setItem("access", r.data.access);
  localStorage.setItem("refresh", r.data.refresh);
  return r.data;
}

export async function register(payload: {username:string; email?:string; password:string; first_name?:string; last_name?:string}) {
  await api.post("/accounts/register/", payload);
}

export async function me() {
  const r = await api.get<User>("/accounts/me/");
  return r.data;
}

export async function listDocuments() {
  const r = await api.get<Document[]>("/library/documents/");
  return r.data;
}

export async function uploadDocument(title: string, file: File) {
  const form = new FormData();
  form.append("title", title);
  form.append("file", file);
  const r = await api.post<Document>("/library/documents/", form, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return r.data;
}

export async function getDocument(id: number) {
  const r = await api.get<Document>(`/library/documents/${id}/`);
  return r.data;
}

export async function deleteDocument(id: number) {
  await api.delete(`/library/documents/${id}/`);
}

// ============ ANNOTATION APIs ============

export async function getAnnotations(documentId: number) {
  const r = await api.get<Annotation[]>(`/library/documents/${documentId}/annotations/`);
  return r.data;
}

export async function createAnnotation(data: Omit<Annotation, 'id' | 'document_title' | 'user' | 'created_at' | 'updated_at'>) {
  const r = await api.post<Annotation>("/library/annotations/", data);
  return r.data;
}

export async function updateAnnotation(id: string, data: Partial<Annotation>) {
  const r = await api.patch<Annotation>(`/library/annotations/${id}/`, data);
  return r.data;
}

export async function deleteAnnotation(id: string) {
  await api.delete(`/library/annotations/${id}/`);
}

export async function bulkDeleteAnnotations(ids: string[]) {
  await api.post("/library/annotations/bulk_delete/", { ids });
}