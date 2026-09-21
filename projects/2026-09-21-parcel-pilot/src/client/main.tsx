/// <reference types="vite/client" />
import { render } from 'preact';
import App from './App';
import './styles.css';

const container = document.getElementById('app') ?? document.getElementById('root');

if (!container) {
  throw new Error('Parcel Pilot could not find the #app mount point.');
}

render(<App />, container);
