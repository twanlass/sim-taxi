#!/bin/sh
# Builds the simulation as a Mac command-line tool, for diffing its traces against the web's.
cd "$(dirname "$0")/../.." && mkdir -p build && swiftc -O -o build/simtrace RocketRides/Sim/*.swift tools/simtrace/main.swift
