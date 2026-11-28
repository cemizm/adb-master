import axios from 'axios';
import { useCommandStore } from '../store/command.store';

const api = axios.create({
  baseURL: '/api',
  timeout: 45000,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  useCommandStore.getState().start();

  return config;
});

api.interceptors.response.use(
  (response) => {
    useCommandStore.getState().finish();
    return response;
  },
  (error) => {
    useCommandStore.getState().finish();
    const message = error.response?.data?.error || error.message || 'Unknown error';
    return Promise.reject(new Error(message));
  }
);

export default api;
