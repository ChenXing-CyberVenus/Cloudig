// Opaque module namespace offered to authored works. Cloudig does not call the
// chart API itself; validation of that API happens in the isolated work runtime.
export * as charts from "recharts";
export * as icons from "lucide-react";
export * as motion from "framer-motion";
export * as three from "three";
export * as fiber from "@react-three/fiber";
// Keep only offline helpers. Importing the whole catalog pulls in model
// loaders, remote environments and a second application-sized dependency tree.
import { OrbitControls } from "@react-three/drei/core/OrbitControls.js";
import { PerspectiveCamera } from "@react-three/drei/core/PerspectiveCamera.js";
import { OrthographicCamera } from "@react-three/drei/core/OrthographicCamera.js";
import { Float } from "@react-three/drei/core/Float.js";
import { Stars } from "@react-three/drei/core/Stars.js";
import { Center } from "@react-three/drei/core/Center.js";
import { Line } from "@react-three/drei/core/Line.js";
import { Grid } from "@react-three/drei/core/Grid.js";
import * as shapes from "@react-three/drei/core/shapes.js";
export const drei = { ...shapes, OrbitControls, PerspectiveCamera, OrthographicCamera, Float, Stars, Center, Line, Grid };
