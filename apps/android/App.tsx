import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {TravelApp} from './TravelApp';

function App() {
  return <SafeAreaProvider><TravelApp/></SafeAreaProvider>;
}

export default App;
